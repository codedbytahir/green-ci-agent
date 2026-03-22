// Raw GitLab pipeline from API
export interface GitLabPipeline {
  id: number;
  status: 'success' | 'failed' | 'canceled' | 'skipped';
  duration: number;          // seconds
  created_at: string;
  ref: string;               // branch name
  sha: string;
}

// Raw GitLab job from API
export interface GitLabJob {
  id: number;
  name: string;
  status: 'success' | 'failed' | 'canceled' | 'skipped';
  duration: number;          // seconds
  stage: string;
  allow_failure: boolean;
  artifacts: GitLabArtifact[];
  runner: {
    description: string;
  };
  cache: CacheConfig[];
}

export interface GitLabArtifact {
  file_type: string;
  size: number;              // bytes
  expire_at: string | null;
}

export interface CacheConfig {
  key: string;
  paths: string[];
  policy?: string;
}

// Output from BehaviorEngine
export interface BehaviorFinding {
  type: 'flaky_job' | 'duration_degradation' | 'recurring_failure' | 'bottleneck_job' | 'anomaly_spike';
  jobName?: string;         // which job, if applicable
  severity: 'high' | 'medium' | 'low';
  data: Record<string, number | string>; // raw numbers Claude will use
  // e.g. { passRate: 0.67, sampledRuns: 15 } for flaky
  // e.g. { currentAvgSeconds: 540, baselineAvgSeconds: 240, changePercent: 125 } for degradation
}

// Output from WasteEngine
export interface WasteFinding {
  type: 'missing_cache' | 'docs_only_trigger' | 'over_parallelization' | 'redundant_tests' | 'artifact_bloat';
  jobName?: string;
  severity: 'high' | 'medium' | 'low';
  data: Record<string, number | string>;
  // e.g. { estimatedWastedSeconds: 180, missRatePercent: 95 } for missing_cache
  hasFix: boolean;          // whether the patcher can auto-fix this
  fix?: YAMLFix;            // the actual fix to apply if hasFix is true
}

// A single patch operation on .gitlab-ci.yml
export interface YAMLFix {
  operation: 'add_cache' | 'add_rules_changes' | 'reduce_parallel' | 'add_artifact_expiry';
  targetJob: string;        // job name in the YAML
  patch: Record<string, unknown>; // the YAML fragment to inject/modify
}

// Aggregated report from ScoreAggregator
export interface UnifiedReport {
  pipelineId: number;
  projectId: number;
  branch: string;
  behaviorScore: number;    // 0-100, lower = more problematic
  wasteScore: number;       // 0-100, lower = more wasteful
  behaviorFindings: BehaviorFinding[];
  wasteFindings: WasteFinding[];
  fixes: YAMLFix[];         // only fixable waste issues
  estimatedSavedSeconds: number;
  changedFiles: string[];   // all files changed in this pipeline's commit
}

// Claude's output
export interface ClaudeReport {
  behaviorSummary: string;  // markdown string
  wasteSummary: string;     // markdown string
  actionItems: string[];    // top 3 recommended actions as plain strings
  mrTitle: string;          // e.g. "Green CI: Save 5 min/run — fix cache + docs guard"
  mrDescription: string;    // full markdown for the MR body
}

// From agent-flow.yaml context
export interface PipelineEvent {
    projectId: number;
    pipelineId: number;
    branch: string;
    sha: string;
}
