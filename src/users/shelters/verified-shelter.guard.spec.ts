import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { VerifiedShelterGuard } from './verified-shelter.guard';

function contextFor(
  user: Record<string, string> | undefined,
): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

describe('VerifiedShelterGuard', () => {
  const findUnique = jest.fn();
  const guard = new VerifiedShelterGuard({
    shelterProfile: { findUnique },
  } as never);

  beforeEach(() => findUnique.mockReset());

  it('lets admins through without a lookup', async () => {
    await expect(
      guard.canActivate(contextFor({ sub: 'a-1', role: 'ADMIN' })),
    ).resolves.toBe(true);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('lets a verified shelter through', async () => {
    findUnique.mockResolvedValue({ verificationStatus: 'VERIFIED' });
    await expect(
      guard.canActivate(contextFor({ sub: 's-1', role: 'SHELTER' })),
    ).resolves.toBe(true);
  });

  it.each([
    ['no application', null],
    ['a pending application', { verificationStatus: 'PENDING' }],
    ['a rejected application', { verificationStatus: 'REJECTED' }],
  ])(
    'blocks a shelter with %s with 403 SHELTER_NOT_VERIFIED',
    async (_label, profile) => {
      findUnique.mockResolvedValue(profile);

      const error = await guard
        .canActivate(contextFor({ userId: 's-1', role: 'SHELTER' }))
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ForbiddenException);
      expect((error as ForbiddenException).getResponse()).toMatchObject({
        code: 'SHELTER_NOT_VERIFIED',
      });
    },
  );
});
