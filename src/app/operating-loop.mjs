import { priorDaySnapshots } from './executive-trends.mjs?v=2.15.0';
import { dateKey } from './calendar-range.mjs?v=2.15.0';
import { detectRisks } from '../risk-detector.mjs?v=2.15.0';
import {
  isGeneratedProjectRisk, projectDecisionEvidence, reconcileDecisions, RISK_FOLLOW_UP,
} from './decision-center.mjs?v=2.15.0';
import { normalizeSourceFacts } from './source-evidence.mjs?v=2.15.0';
import {
  METRIC_CATALOG, actualMetrics, buildDailySnapshots, calculateGap, validateTarget,
} from './targets.mjs?v=2.15.0';
import { classifySourceHealth } from './source-health.mjs?v=2.15.0';
import { generateCeoBrief, shouldGenerateBrief } from './daily-brief.mjs?v=2.15.0';
import { humanText } from './value-utils.mjs?v=2.15.0';

function required(value, name) {
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function clone(value) {
  return value == null ? value : structuredClone(value);
}

function decisionItems(source, records, risks) {
  const recordById = new Map(records.map((record) => [String(record.id), record]));
  return risks.map((risk) => {
    const record = recordById.get(risk.recordId) || {};
    return {
      ...risk,
      source,
      sourceRecordId: record.sourceRecordId || risk.recordId,
      category: risk.reasons?.[0]?.code || 'risk',
      factSummary: `${humanText(risk.name, humanText(record.merchantName || record.projectName || record.name, String(risk.recordId)))}：${risk.reasons.map((reason) => reason.label).join('；')}`,
      recommendedAction: RISK_FOLLOW_UP,
      severity: risk.level === '高' ? 'high' : 'medium',
      sourceUpdatedAt: record.updatedAt || null,
    };
  });
}

export function createOperatingLoop({
  userId,
  deviceId,
  now = () => new Date().toISOString(),
  date = () => dateKey(now()),
  refreshBusiness,
  approvalClient,
  saveSnapshots = async () => {},
  saveHealth = async () => {},
  getTasks = () => [],
  initialState = {},
} = {}) {
  required(userId, 'userId');
  required(deviceId, 'deviceId');
  required(refreshBusiness, 'refreshBusiness');
  required(approvalClient, 'approvalClient');

  const state = {
    sources: Object.fromEntries(Object.entries(clone(initialState.sources) || {})
      .map(([source, facts]) => [source, normalizeSourceFacts(source, facts)])),
    decisions: clone(initialState.decisions) || [],
    targets: clone(initialState.targets) || [],
    gaps: clone(initialState.gaps) || [],
    briefs: clone(initialState.briefs) || [],
    health: clone(initialState.health) || [],
    conflicts: clone(initialState.conflicts) || [],
    approvals: clone(initialState.approvals) || [],
  };

  function briefInput() {
    const decisions = projectDecisionEvidence(state.decisions, state.sources.huahuo);
    return {
      wanjia: state.sources.wanjia,
      huahuo: state.sources.huahuo,
      targetGaps: state.gaps,
      decisions,
      health: state.health,
      risks: decisions.filter((item) => item.status === 'open' && !item.verificationReason),
      calendarConflicts: state.conflicts,
      tasks: clone(getTasks()) || [],
    };
  }

  return {
    getState() { return clone(state); },

    // A committed sync is a complete collection, including remote removals.
    replaceSyncedDecisions(decisions) {
      if (!Array.isArray(decisions)) throw new TypeError('decisions must be an array');
      state.decisions = clone(decisions);
      return clone(state.decisions);
    },

    updateDecision(decision) {
      const id = required(decision?.id, 'decision id');
      const index = state.decisions.findIndex((item) => item.id === id);
      if (index === -1) throw new Error(`decision not found: ${id}`);
      state.decisions[index] = clone(decision);
      return clone(state.decisions[index]);
    },

    async refresh(source) {
      const previous = state.health.find(item => item.source === source);
      const setHealth = row => { state.health = [...state.health.filter(item => item.source !== source), row]; };
      let facts;
      let stage = 'source_read_failed';
      try {
        facts = normalizeSourceFacts(source, await refreshBusiness(source));
        const checkedAt = now();
        const health = classifySourceHealth({ ...facts.health, source }, { now: checkedAt });
        const contractVersion = facts.contractVersion || '1.3';
        const duration = facts.health?.durationMs;
        const durationMs = Number.isInteger(duration) && duration >= 0 ? duration : null;
        // Persist fresh observations only. A refresh of one company must not
        // carry yesterday's cached metrics for another source into a new day.
        const today = date();
        const fetchedAt = facts.fetchedAt || health.lastSuccessAt;
        if (health.state === 'synced' && fetchedAt && dateKey(fetchedAt) === today) {
          const metrics = actualMetrics({ [source]: { ...facts, fetchedAt } });
          const snapshots = buildDailySnapshots(metrics, { userId, date: today, contractVersion });
          if (source==='wanjia') snapshots.push(...priorDaySnapshots(facts,{userId,date:today}));
          if (source==='huahuo' && facts.summary?.amountBasis==='project_matched') {
            for(const snap of snapshots) if (snap.metricKey==='huahuo.outstandingAmount') snap.contractVersion='project-matched.v1';
          }
          stage = 'snapshot_persist_failed';
          if (snapshots.length) await saveSnapshots(snapshots);
        }
        // Never acknowledge a successful refresh before its metrics persist.
        stage = 'source_health_persist_failed';
        await saveHealth({ ...health, durationMs, contractVersion });
        state.sources[source] = clone(facts);
        setHealth(health);
      } catch (error) {
        setHealth(classifySourceHealth({
          source, failed: true, safeCode: stage, lastSuccessAt: previous?.lastSuccessAt,
        }, { now: now() }));
        throw error;
      }

      // Missing coverage is not evidence of resolution. Only run detectors
      // for supported sources with a current, validated record collection.
      if (!['wanjia','huahuo'].includes(source)
          || state.health.find(item => item.source === source)?.state !== 'synced'
          || ['pending_sync','validation_failed','historical_snapshot'].includes(facts.dataStatus?.state)
          || ['failed','pending'].includes(facts.dataStatus?.validation)
          || !(Array.isArray(facts.records) || Array.isArray(facts.records?.records))) return clone(facts);
      const sourceRecords = Array.isArray(facts.records)
        ? facts.records
        : (Array.isArray(facts.records?.records) ? facts.records.records : []);
      const sourceRisks = detectRisks(sourceRecords, source, { asOf: new Date(now()) });
      const existingForSource = state.decisions.filter((item) => item.source === source);
      const otherSources = state.decisions.filter((item) => item.source !== source);
      // Complete project coverage still cannot prove the status of linked
      // deliveries and receipts. Retain unmatched decisions for manual review.
      const sourceCoverage = source !== 'huahuo'
        && (facts?.health?.coverageComplete === true || facts?.dataStatus?.coverageComplete === true);
      const reconciled = reconcileDecisions(
        existingForSource,
        decisionItems(source, sourceRecords, sourceRisks),
        {
          now: now(), deviceId, sourceCoverage,
          preserveDecision: item => item.requiresCeoDecision != null || Boolean(item.decisionScope)
            || item.recommendedAction !== RISK_FOLLOW_UP
            || (source === 'huahuo' && !isGeneratedProjectRisk(item)),
        },
      );
      state.decisions = [...otherSources, ...reconciled].sort((left, right) => left.id.localeCompare(right.id, 'zh-CN'));
      return clone(facts);
    },

    confirmTargets(targets = []) {
      state.targets = targets.map((target) => validateTarget(target));
      const metrics = actualMetrics(state.sources);
      state.gaps = state.targets.map((target) => ({
        ...target,
        label: METRIC_CATALOG[target.metricKey].label,
        target: target.value,
        ...calculateGap(target, metrics[target.metricKey]?.value),
      }));
      return clone(state.gaps);
    },

    ensureDailyBrief() {
      const input = briefInput();
      const today = date();
      if (shouldGenerateBrief(state.briefs, input, { date: today })) {
        state.briefs.push(generateCeoBrief(input, { date: today, now: now() }));
      }
      return clone([...state.briefs].reverse().find((brief) => brief.date === today));
    },

    setConflicts(conflicts = []) {
      state.conflicts = clone(conflicts);
      return clone(state.conflicts);
    },

    async previewFeishu(proposal) {
      const approval = await approvalClient.preview(clone(proposal));
      state.approvals = [...state.approvals.filter((item) => item.approvalId !== approval.approvalId), clone(approval)];
      return clone(approval);
    },

    async executeFeishu(approvalId) {
      const result = await approvalClient.execute(approvalId);
      if (result?.verified !== true) throw new Error('readback verification required');
      state.approvals = state.approvals.map((item) => item.approvalId === approvalId ? { ...item, ...clone(result) } : item);
      return clone(result);
    },
  };
}
