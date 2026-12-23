import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

/**
 * `User.trustScore` is a cached projection of the newest TrustScore snapshot.
 * TrustScoreService is the only code allowed to write it; everything else
 * changes trust by logging a domain event that the trust projection consumes.
 *
 * This test parses every non-test source file and fails when `trustScore` is
 * written anywhere else, either as a key of Prisma write data (`data`,
 * `create`, `update`, including nested relation writes) or from raw SQL.
 */

const SRC_ROOT = path.resolve(__dirname, '..');
const ALLOWED_WRITERS = new Set(['trust/trust-score.service.ts']);
const WRITE_KEYS = new Set(['data', 'create', 'update']);

function propertyName(name: ts.PropertyName): string | undefined {
  if (
    ts.isIdentifier(name) ||
    ts.isStringLiteral(name) ||
    ts.isNoSubstitutionTemplateLiteral(name)
  ) {
    return name.text;
  }
  return undefined;
}

/** True when `node` sits (directly or through arrays) under a write key. */
function isInsideWriteData(objectLiteral: ts.Node): boolean {
  let node: ts.Node = objectLiteral;
  while (
    node.parent &&
    (ts.isArrayLiteralExpression(node.parent) ||
      ts.isParenthesizedExpression(node.parent) ||
      ts.isAsExpression(node.parent) ||
      ts.isSatisfiesExpression(node.parent))
  ) {
    node = node.parent;
  }
  const holder = node.parent;
  if (!holder || !ts.isPropertyAssignment(holder)) return false;
  const key = propertyName(holder.name);
  return key !== undefined && WRITE_KEYS.has(key);
}

function isRawSqlWrite(text: string): boolean {
  return /"trustScore"/.test(text) && /\b(update|insert)\b/i.test(text);
}

export function findTrustScoreWrites(
  fileName: string,
  source: string,
): number[] {
  const file = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  const lines: number[] = [];
  const report = (node: ts.Node) =>
    lines.push(file.getLineAndCharacterOfPosition(node.getStart()).line + 1);

  const visit = (node: ts.Node) => {
    if (
      (ts.isPropertyAssignment(node) ||
        ts.isShorthandPropertyAssignment(node)) &&
      propertyName(node.name) === 'trustScore' &&
      ts.isObjectLiteralExpression(node.parent) &&
      isInsideWriteData(node.parent)
    ) {
      report(node);
    }

    if (
      (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
      isRawSqlWrite(node.text)
    ) {
      report(node);
    }

    if (ts.isTemplateExpression(node)) {
      const text = [
        node.head.text,
        ...node.templateSpans.map((span) => span.literal.text),
      ].join(' ');
      if (isRawSqlWrite(text)) report(node);
    }

    ts.forEachChild(node, visit);
  };

  visit(file);
  return lines;
}

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts')
      ? [full]
      : [];
  });
}

describe('User.trustScore single writer', () => {
  it('is written only by TrustScoreService', () => {
    const offenders = sourceFiles(SRC_ROOT).flatMap((file) => {
      const relative = path.relative(SRC_ROOT, file).split(path.sep).join('/');
      if (ALLOWED_WRITERS.has(relative)) return [];
      return findTrustScoreWrites(file, fs.readFileSync(file, 'utf8')).map(
        (line) => `src/${relative}:${line}`,
      );
    });

    expect(offenders).toEqual([]);
  });

  it('still finds the write in TrustScoreService (the scan is not blind)', () => {
    const file = path.join(SRC_ROOT, 'trust/trust-score.service.ts');
    expect(
      findTrustScoreWrites(file, fs.readFileSync(file, 'utf8')).length,
    ).toBeGreaterThan(0);
  });

  describe('detector', () => {
    const detect = (code: string) => findTrustScoreWrites('sample.ts', code);

    it.each([
      [
        'update data',
        `tx.user.update({ where: { id }, data: { trustScore: 1 } });`,
      ],
      [
        'shorthand',
        `prisma.user.update({ where: { id }, data: { trustScore } });`,
      ],
      [
        'upsert create',
        `prisma.user.upsert({ where, update: {}, create: { email, trustScore: 9 } });`,
      ],
      [
        'createMany array',
        `prisma.user.createMany({ data: [{ email, trustScore: 9 }] });`,
      ],
      [
        'nested relation write',
        `prisma.pet.update({ where, data: { currentOwner: { update: { trustScore: 3 } } } });`,
      ],
      [
        'cast data',
        `prisma.user.update({ where, data: { trustScore: 1 } as any });`,
      ],
      [
        'raw sql',
        'prisma.$executeRaw`UPDATE "users" SET "trustScore" = ${score}`;',
      ],
      [
        'raw sql string',
        `prisma.$executeRawUnsafe('UPDATE users SET "trustScore" = 1');`,
      ],
    ])('flags a %s', (_label, code) => {
      expect(detect(code)).toHaveLength(1);
    });

    it.each([
      ['select', `prisma.user.findMany({ select: { trustScore: true } });`],
      ['orderBy', `prisma.user.findMany({ orderBy: { trustScore: 'desc' } });`],
      ['where', `prisma.user.count({ where: { trustScore: { gte: 80 } } });`],
      ['plain object', `const view = { trustScore: user.trustScore };`],
      ['raw read', 'prisma.$queryRaw`SELECT "trustScore" FROM "users"`;'],
    ])('ignores a %s', (_label, code) => {
      expect(detect(code)).toEqual([]);
    });
  });
});
