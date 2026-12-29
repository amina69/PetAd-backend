import type { ApprovalDecision, ApprovalRuleEntity } from './approval-rule.entity';

export function evaluateApproval(
  rule: ApprovalRuleEntity,
  decisions: ApprovalDecision[],
): 'PENDING' | 'GRANTED' | 'REJECTED' {
  // vetoOnReject short-circuits on first rejection
  if (rule.vetoOnReject && decisions.some((d) => d.decision === 'REJECTED')) {
    return 'REJECTED';
  }

  if (rule.mode === 'PARALLEL') {
    const grants = decisions.filter((d) => d.decision === 'GRANTED').length;
    if (grants >= rule.quorum) return 'GRANTED';

    // If quorum can no longer be reached, reject
    const remaining = rule.requiredGroups.length - decisions.length;
    if (grants + remaining < rule.quorum) return 'REJECTED';

    // Rejection without veto: if all possible voters rejected, reject
    const rejects = decisions.filter((d) => d.decision === 'REJECTED').length;
    if (rejects > rule.requiredGroups.length - rule.quorum) return 'REJECTED';

    return 'PENDING';
  }

  // SEQUENTIAL: each requiredGroup must have at least one grant before proceeding
  for (const group of rule.requiredGroups) {
    const groupDecisions = decisions.filter((d) => d.deciderRole === group);
    if (groupDecisions.length === 0) return 'PENDING';
    if (groupDecisions.some((d) => d.decision === 'REJECTED')) return 'REJECTED';
    if (!groupDecisions.some((d) => d.decision === 'GRANTED')) return 'PENDING';
  }

  return 'GRANTED';
}