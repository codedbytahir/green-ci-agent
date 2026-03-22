# Green CI Agent — SPEC.md

> Feed this file to Gemini (or any AI coding agent) as the primary context.
> It is self-contained. The agent should read it fully before writing a single line.

---

## 1. What We Are Building

**Green CI Agent** is a GitLab Duo custom agent that automatically monitors CI/CD pipeline behavior and eliminates compute waste — then explains everything in plain English using the Anthropic Claude API.

It has two combined responsibilities:

### Pillar 1 — Behavior Intelligence
Watches pipelines over time and detects:
- **Flaky jobs** — jobs that pass/fail inconsistently across runs
- **Duration degradation** — pipelines that are silently getting slower over days/weeks
- **Recurring failure patterns** — the same job failing on the same branch or time window
- **Bottleneck jobs** — one job consuming >60% of total pipeline time and blocking downstream jobs
- **Anomaly spikes** — single runs that are 2x+ longer than the rolling average

### Pillar 2 — Waste Elimination
Analyzes each pipeline run for wasted compute and detects:
- **Missing cache** — dependencies re-downloaded on every run because no `cache:` block exists
- **Docs-only trigger** — full pipeline fired when only `.md`, `.txt`, `.png`, `.svg` files changed
- **Over-parallelization** — `parallel:` value too high relative to actual job duration
- **Redundant test runs** — identical test suite running in 2+ parallel jobs
- **Artifact bloat** — artifacts >100MB with no `expire_in` set

### What the agent produces on every pipeline run:
1. A **pipeline comment** — always posted. Contains the behavior report + waste report in Markdown, written by Claude in plain developer-friendly language.
2. An **auto Merge Request** — opened only when waste fixes exist. Contains the patched `.gitlab-ci.yml` with optimizations already applied. MR title includes estimated minutes saved.

### What this is NOT:
- Not a chatbot or Q&A tool
- Not a code reviewer (we do not touch source code, only `.gitlab-ci.yml`)
- Not a deployment tool
- Does not auto-merge the generated MR — always human-reviewed

---

## 2. Approach

### Agent Platform
This is built on the **GitLab Duo Agent Platform** using a custom agent definition. The entry point is `agent-flow.yaml` which registers the agent to receive pipeline completion events as triggers. The TypeScript handler runs when the trigger fires.

### Overall data flow

```
Pipeline completes (any status)
         |
         v
[Fetcher] — pulls all pipeline data from GitLab APIs
         |
    _____|_____
   |           |
   v           v
[BehaviorEngine]  [WasteEngine]
   |           |
   |___________|
         |
         v
[ScoreAggregator] — merges findings into unified report
         |
         v
[ClaudeExplainer] — sends report to Anthropic API, receives plain-English output
         |
    _____|_____
   |           |
   v           v
[MRCreator]  [CommentPoster]
(if waste    (always runs)
 fixes exist)
```

### Key design decisions

**Decision 1 — Pull data, don't stream.**
The agent is triggered on pipeline completion. It then pulls data synchronously from GitLab REST APIs. No real-time streaming. This keeps the implementation simple and within the Duo Agent Platform's event model.

**Decision 2 — Last 30 runs as the baseline.**
Both engines use the last 30 pipeline runs on the same branch as the historical baseline. 30 runs provides enough signal without being too expensive to fetch. If fewer than 5 runs exist, skip the behavior engine entirely and only run the waste engine.

**Decision 3 — Waste fixes are always conservative.**
The YAML patcher only applies changes that are safe and non-breaking:
- Adding `cache:` blocks
- Adding `rules: changes:` conditions
- Reducing `parallel:` values
- Adding `expire_in:` to artifacts

It never removes jobs, never changes test commands, never modifies `script:` blocks.

**Decision 4 — Claude is the only narrator.**
Raw findings from both engines are never shown directly to users. Everything passes through Claude first. Claude writes both the pipeline comment and the MR description. The agent just collects data and passes structured JSON to Claude.

**Decision 5 — Silent exit on clean pipelines.**
If both engines find zero issues, the agent exits without posting anything. No noise. No "your pipeline looks good!" messages. Only fire when there's something to say.

---

## 3. How to Build It

### 3.1 Project structure

```
green-ci-agent/
├── agent-flow.yaml          # GitLab Duo Agent Platform definition
├── package.json
├── tsconfig.json
├── .env.example
├── README.md
└── src/
    ├── index.ts             # Main handler — orchestrates the full flow
    ├── types.ts             # All TypeScript interfaces
    ├── fetcher.ts           # All GitLab API calls
    ├── engines/
    │   ├── behavior.ts      # Behavior Intelligence Engine
    │   └── waste.ts         # Waste Elimination Engine
    ├── aggregator.ts        # Merges both engine outputs
    ├── claude.ts            # Anthropic API integration
    ├── patcher.ts           # YAML patcher for .gitlab-ci.yml
    └── output/
        ├── mr.ts            # Auto MR creator
        └── comment.ts       # Pipeline comment poster
```

---

### 3.2 agent-flow.yaml

This file defines the GitLab Duo Agent Platform trigger. It must be at the project root.

```yaml
name: green-ci-agent
description: Monitors pipeline behavior and eliminates CI waste automatically
version: 1.0.0

triggers:
  - type: pipeline
    events:
      - pipeline_completed

handler:
  runtime: node
  entrypoint: src/index.ts

context:
  - pipeline
  - project
  - repository

tools:
  - gitlab_api
  - create_merge_request
  - create_note
```

---

### 3.3 Environment variables

```bash
# .env.example
GITLAB_TOKEN=           # Personal access token with api, read_api, write_repository scopes
GITLAB_URL=             # e.g. https://gitlab.com
ANTHROPIC_API_KEY=      # Anthropic API key
WASTE_SCORE_THRESHOLD=30   # Minimum waste score (0-100) to trigger MR creation
BEHAVIOR_MIN_RUNS=5        # Minimum pipeline runs needed to run behavior analysis
HISTORY_RUNS=30            # How many past runs to fetch for baseline
```

---

### 3.4 types.ts — all data shapes

```typescript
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
```

---

### 3.5 fetcher.ts — GitLab API calls

All calls use the GitLab REST API v4. Base URL: `${GITLAB_URL}/api/v4`.

```typescript
// Fetch the current pipeline's jobs
GET /projects/:projectId/pipelines/:pipelineId/jobs
Response: GitLabJob[]

// Fetch last N pipelines on the same branch (for history/baseline)
GET /projects/:projectId/pipelines?ref=:branch&per_page=:HISTORY_RUNS
Response: GitLabPipeline[]

// For each historical pipeline, fetch its jobs (to get per-job durations)
GET /projects/:projectId/pipelines/:pipelineId/jobs
Response: GitLabJob[]

// Fetch current .gitlab-ci.yml content
GET /projects/:projectId/repository/files/.gitlab-ci.yml?ref=:branch
Response: { content: string (base64 encoded) }

// Fetch list of files changed in the commit that triggered this pipeline
GET /projects/:projectId/repository/commits/:sha/diff
Response: Array<{ new_path: string, old_path: string }>
```

The fetcher must:
- Use `Authorization: Bearer ${GITLAB_TOKEN}` header on all requests
- Handle pagination for jobs (GitLab returns max 100 per page, use `?per_page=100`)
- Decode the base64 YAML content using `Buffer.from(content, 'base64').toString('utf8')`
- Return typed responses matching the interfaces in `types.ts`
- Throw descriptive errors on non-200 responses

---

### 3.6 engines/behavior.ts — Behavior Intelligence Engine

**Input:** current pipeline data + array of historical pipelines with their jobs
**Output:** `BehaviorFinding[]`

Implement these five detection functions:

#### detectFlakyJobs
```
For each job name that appears in at least 8 of the last 15 runs:
  passRate = successfulRuns / totalRuns
  if passRate > 0.15 AND passRate < 0.85 → FLAKY
  severity: high if passRate < 0.5, medium otherwise
  data: { passRate, sampledRuns, failedRuns }
```

#### detectDurationDegradation
```
baselineAvg = average duration of oldest 20 of the 30 historical runs
recentAvg   = average duration of most recent 7 runs
changePercent = ((recentAvg - baselineAvg) / baselineAvg) * 100
if changePercent > 40 → DEGRADATION
severity: high if > 80%, medium if > 40%
data: { currentAvgSeconds: recentAvg, baselineAvgSeconds: baselineAvg, changePercent }
```

#### detectRecurringFailures
```
For each failed job in the current pipeline:
  Look at last 15 runs — count how many times this exact job failed
  if failCount >= 4 AND failCount / 15 > 0.25 → RECURRING_FAILURE
  severity: high if failCount >= 7, medium otherwise
  data: { jobName, failCount, sampledRuns: 15 }
```

#### detectBottleneckJobs
```
totalDuration = sum of all job durations in current pipeline
For each job:
  share = job.duration / totalDuration
  if share > 0.55 → BOTTLENECK
  severity: high if share > 0.70, medium otherwise
  data: { jobName, jobDurationSeconds: job.duration, totalDurationSeconds: totalDuration, sharePercent: share * 100 }
```

#### detectAnomalySpike
```
historicalAvg = average total duration across last 30 runs
currentDuration = current pipeline total duration
ratio = currentDuration / historicalAvg
if ratio > 1.8 → ANOMALY_SPIKE
severity: high if ratio > 2.5, medium otherwise
data: { currentSeconds: currentDuration, historicalAvgSeconds: historicalAvg, ratio }
```

---

### 3.7 engines/waste.ts — Waste Elimination Engine

**Input:** current pipeline jobs + current `.gitlab-ci.yml` content (string) + changedFiles list
**Output:** `WasteFinding[]`

Implement these five detection functions:

#### detectMissingCache
```
Parse the YAML. For each job that has a package manager signature in its script:
  Signatures: 'npm install', 'npm ci', 'yarn install', 'pip install', 'bundle install', 'composer install'
  Check if the job has a `cache:` block in the YAML
  If NO cache block → MISSING_CACHE
  If cache block exists but job.cache array from API shows 0 hits over last 5 runs → MISSING_CACHE (misconfigured)
  estimatedWastedSeconds = average duration of the install step (approximate as 30% of job duration if unavailable)
  hasFix: true
  fix: { operation: 'add_cache', targetJob: jobName, patch: <appropriate cache block based on package manager> }
```

Cache blocks to generate per package manager:
- npm/yarn: `{ key: { files: ['package-lock.json'] }, paths: ['node_modules/'] }`
- pip: `{ key: { files: ['requirements.txt'] }, paths: ['.pip-cache/'] }`
- bundler: `{ key: { files: ['Gemfile.lock'] }, paths: ['vendor/bundle/'] }`

#### detectDocsOnlyTrigger
```
docsExtensions = ['.md', '.txt', '.rst', '.png', '.jpg', '.svg', '.gif', '.pdf']
allDocsOnly = changedFiles.every(f => docsExtensions.some(ext => f.endsWith(ext)))
if allDocsOnly AND pipeline ran more than 2 jobs → DOCS_ONLY_TRIGGER
severity: high always (this wastes the entire pipeline)
estimatedWastedSeconds = current pipeline total duration
hasFix: true
fix: { operation: 'add_rules_changes', targetJob: '*', patch: <rules block> }
```

Rules block to add to heavy jobs (test, build, deploy stages):
```yaml
rules:
  - changes:
      - "**/*.{js,ts,py,rb,go,java,cs,cpp,c,h,yml,yaml,json,toml}"
    when: always
  - when: never
```

#### detectOverParallelization
```
For each job with parallel: N in the YAML:
  avgJobDuration = average duration of this job across last 10 runs (divided by N for per-instance estimate)
  if N > 3 AND avgJobDuration < 90 → OVER_PARALLELIZATION
  suggestedParallel = max(2, Math.ceil(N / 2))
  hasFix: true
  fix: { operation: 'reduce_parallel', targetJob: jobName, patch: { parallel: suggestedParallel } }
  data: { currentParallel: N, suggestedParallel, avgInstanceSeconds: avgJobDuration }
```

#### detectRedundantTests
```
Group jobs by their `script` content (compare after stripping whitespace)
If 2+ jobs have identical script blocks AND identical stage → REDUNDANT_TESTS
severity: medium
hasFix: false (too risky to auto-remove jobs)
data: { duplicateJobNames: string[], count: number }
```

#### detectArtifactBloat
```
For each job:
  totalArtifactSize = sum of artifact.size for all artifacts
  hasExpiry = artifacts.some(a => a.expire_at !== null)
  if totalArtifactSize > 100_000_000 AND !hasExpiry → ARTIFACT_BLOAT
  hasFix: true
  fix: { operation: 'add_artifact_expiry', targetJob: jobName, patch: { artifacts: { expire_in: '1 hour' } } }
  data: { jobName, totalArtifactSizeMB: totalArtifactSize / 1_000_000 }
```

---

### 3.8 aggregator.ts — Score Aggregator

**Input:** `BehaviorFinding[]` + `WasteFinding[]` + raw pipeline data
**Output:** `UnifiedReport`

```typescript
function calculateBehaviorScore(findings: BehaviorFinding[]): number {
  // Start at 100, subtract per finding
  // high severity: -25, medium: -15, low: -8
  // Floor at 0
}

function calculateWasteScore(findings: WasteFinding[]): number {
  // Start at 100, subtract per finding
  // high severity: -30, medium: -20, low: -10
  // Floor at 0
}

function calculateSavedSeconds(wasteFindings: WasteFinding[]): number {
  // Sum all estimatedWastedSeconds from waste findings that have hasFix: true
}
```

The aggregator collects all `fix` fields from WasteFinding items where `hasFix === true` into the `fixes` array on the UnifiedReport.

---

### 3.9 patcher.ts — YAML Patcher

**Input:** raw `.gitlab-ci.yml` string + `YAMLFix[]`
**Output:** patched `.gitlab-ci.yml` string

Use `js-yaml` to parse the YAML. Apply each fix:

```typescript
// add_cache: deep-merge the cache block into the target job
// add_rules_changes: add/replace the rules block on heavy-stage jobs (test, build, deploy)
// reduce_parallel: update the parallel: value on the target job
// add_artifact_expiry: add expire_in to the artifacts block of the target job
```

Rules for safe patching:
- Never remove any existing key unless explicitly replacing it (parallel value)
- If the job already has a `cache:` block, skip the add_cache fix for that job
- If the job already has `rules:`, prepend the docs-only rule condition rather than replacing
- Always serialize back with `js-yaml.dump()` with `{ lineWidth: 120, noRefs: true }`
- If any fix fails to apply cleanly, skip it and continue — never crash the whole patcher

---

### 3.10 claude.ts — Anthropic API Integration

**Model:** `claude-sonnet-4-20250514`
**Max tokens:** `1500`

Build the prompt as follows:

```typescript
const systemPrompt = `You are a CI/CD pipeline analyst embedded in a GitLab agent. 
You receive structured pipeline analysis data and write clear, developer-friendly reports.
Your tone is direct and helpful — like a senior engineer explaining something to a teammate.
Never use jargon without explaining it. Always quantify impact in minutes or percentages.
Write in Markdown. Keep the behavior summary under 120 words. Keep the waste summary under 120 words.
List exactly 3 action items. Write one MR title under 80 characters. Write the MR description in full Markdown.`;

const userPrompt = `Here is the pipeline analysis report. Write the summaries and MR content.

PIPELINE: #${report.pipelineId} on branch ${report.branch}
BEHAVIOR SCORE: ${report.behaviorScore}/100
WASTE SCORE: ${report.wasteScore}/100

BEHAVIOR FINDINGS:
${JSON.stringify(report.behaviorFindings, null, 2)}

WASTE FINDINGS:
${JSON.stringify(report.wasteFindings, null, 2)}

ESTIMATED SAVINGS: ${Math.round(report.estimatedSavedSeconds / 60)} minutes per run if all fixes are applied

Respond with a JSON object with exactly these keys:
{
  "behaviorSummary": "...",
  "wasteSummary": "...",
  "actionItems": ["...", "...", "..."],
  "mrTitle": "...",
  "mrDescription": "..."
}
Return only the JSON. No markdown fences. No preamble.`;
```

Parse the response:
```typescript
const content = response.content[0].text;
const claudeReport: ClaudeReport = JSON.parse(content);
```

Handle errors: if JSON.parse fails, retry once with a stricter prompt. If retry fails, use fallback hardcoded strings so the agent doesn't crash.

---

### 3.11 output/mr.ts — Auto MR Creator

Only called when `report.fixes.length > 0` AND `report.wasteScore < WASTE_SCORE_THRESHOLD`.

Steps:
1. Get the patched YAML string from patcher
2. Create a new branch: `green-ci/pipeline-${pipelineId}-fixes`
3. Commit the patched `.gitlab-ci.yml` to the new branch
4. Open an MR from that branch to the pipeline's source branch

```typescript
// Step 1: Create branch
POST /projects/:projectId/repository/branches
Body: { branch: 'green-ci/pipeline-{pipelineId}-fixes', ref: sourceBranch }

// Step 2: Commit the patched file
PUT /projects/:projectId/repository/files/.gitlab-ci.yml
Body: {
  branch: 'green-ci/pipeline-{pipelineId}-fixes',
  content: patchedYaml,           // plain string (not base64)
  commit_message: 'Green CI: apply pipeline optimizations',
  encoding: 'text'
}

// Step 3: Create MR
POST /projects/:projectId/merge_requests
Body: {
  source_branch: 'green-ci/pipeline-{pipelineId}-fixes',
  target_branch: sourceBranch,
  title: claudeReport.mrTitle,
  description: claudeReport.mrDescription,
  labels: 'green-ci'
}
```

If the branch already exists (409 error on step 1), skip step 1 and go straight to step 2.

---

### 3.12 output/comment.ts — Pipeline Comment Poster

Always called after Claude returns. Posts a structured Markdown comment to the pipeline.

```typescript
// Post comment on the pipeline
POST /projects/:projectId/pipelines/:pipelineId/notes
Body: {
  body: buildCommentBody(claudeReport, report)
}

function buildCommentBody(claude: ClaudeReport, report: UnifiedReport): string {
  return `## 🌱 Green CI Report — Pipeline #${report.pipelineId}

**Behavior Score:** ${report.behaviorScore}/100 · **Waste Score:** ${report.wasteScore}/100

---

### 🩺 Pipeline Behavior
${claude.behaviorSummary}

---

### ⚡ Waste Analysis
${claude.wasteSummary}

---

### 🎯 Top 3 Actions
${claude.actionItems.map((item, i) => `${i + 1}. ${item}`).join('\n')}

${report.fixes.length > 0 ? `---\n*Auto-fix MR opened: see linked merge request*` : ''}
`;
}
```

---

### 3.13 src/index.ts — Main Orchestrator

```typescript
export async function handler(event: PipelineEvent): Promise<void> {
  const { projectId, pipelineId, branch, sha } = event;

  // 1. Fetch all data
  const currentJobs = await fetcher.getJobs(projectId, pipelineId);
  const history = await fetcher.getHistory(projectId, branch, HISTORY_RUNS);
  const ciYaml = await fetcher.getCIYaml(projectId, branch);
  const changedFiles = await fetcher.getChangedFiles(projectId, sha);

  // 2. Run both engines in parallel
  const [behaviorFindings, wasteFindings] = await Promise.all([
    history.length >= BEHAVIOR_MIN_RUNS
      ? behaviorEngine.analyze(currentJobs, history)
      : [],
    wasteEngine.analyze(currentJobs, ciYaml, changedFiles)
  ]);

  // 3. Silent exit if nothing found
  if (behaviorFindings.length === 0 && wasteFindings.length === 0) {
    return;
  }

  // 4. Aggregate
  const report = aggregator.build({
    pipelineId, projectId, branch,
    behaviorFindings, wasteFindings,
    currentJobs, changedFiles
  });

  // 5. Get Claude's explanation
  const claudeReport = await claudeExplainer.explain(report);

  // 6. Post comment (always)
  await commentPoster.post(projectId, pipelineId, claudeReport, report);

  // 7. Open MR (only if waste fixes exist)
  if (report.fixes.length > 0 && report.wasteScore < Number(process.env.WASTE_SCORE_THRESHOLD)) {
    const patchedYaml = patcher.apply(ciYaml, report.fixes);
    await mrCreator.create(projectId, pipelineId, branch, patchedYaml, claudeReport);
  }
}
```

---

### 3.14 package.json dependencies

```json
{
  "dependencies": {
    "@anthropic-ai/sdk": "^0.39.0",
    "js-yaml": "^4.1.0",
    "dotenv": "^16.0.0"
  },
  "devDependencies": {
    "typescript": "^5.4.0",
    "@types/node": "^20.0.0",
    "@types/js-yaml": "^4.0.9",
    "jest": "^29.0.0",
    "ts-jest": "^29.0.0",
    "@types/jest": "^29.0.0"
  }
}
```

---

### 3.15 tsconfig.json

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "commonjs",
    "lib": ["ES2022"],
    "outDir": "./dist",
    "rootDir": "./src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true
  },
  "include": ["src/**/*"],
  "exclude": ["node_modules", "dist"]
}
```

---

## 4. Constraints and Rules for the AI Agent Building This

### What you MUST do:
- Follow the file structure in section 3.1 exactly — do not invent new files or merge modules
- Implement every detection function in sections 3.6 and 3.7 — all five behavior + all five waste
- All GitLab API calls must go through `fetcher.ts` — no inline fetch calls in other modules
- All Anthropic API calls must go through `claude.ts` — no inline calls elsewhere
- The main handler in `index.ts` must match the flow in section 3.13 exactly
- Every function must have explicit TypeScript types — no `any`, no implicit types
- Handle all GitLab API errors with try/catch and throw descriptive errors
- The patcher must never crash — if a fix fails, log the error and skip that fix

### What you MUST NOT do:
- Do not add a web server, Express, or HTTP listener — this is not an HTTP service
- Do not add a database — no Redis, no Postgres, no SQLite
- Do not add Slack or email notification code
- Do not touch source code files — only `.gitlab-ci.yml` is ever read or modified
- Do not auto-merge the generated MR
- Do not add UI or dashboard code
- Do not add authentication middleware — the GITLAB_TOKEN env var is all that's needed

### Error handling philosophy:
- Fetcher errors → throw (caller handles)
- Engine errors → catch internally, return empty findings array, log the error
- Patcher errors per-fix → skip the failing fix, continue with others
- Claude API errors → retry once, then use hardcoded fallback strings
- MR creation errors → log and skip (comment still gets posted)
- Comment posting errors → log and throw (this is the primary output)

---

## 5. How to Verify It Works

### Manual test flow:
1. Create a test GitLab project with a bloated `.gitlab-ci.yml` (no cache, high parallel, no artifact expiry)
2. Push a commit that changes only a `.md` file
3. Watch the pipeline run — agent should fire on completion
4. Verify: pipeline comment appears with behavior + waste sections
5. Verify: MR opens with patched `.gitlab-ci.yml`
6. Check the MR diff — it should show added cache block, added docs-only rules, reduced parallel value

### Example `.gitlab-ci.yml` to use for testing (intentionally bad):
```yaml
test:unit:
  image: node:20
  parallel: 8
  script:
    - npm install
    - npm test
  artifacts:
    paths:
      - coverage/

test:integration:
  image: node:20
  parallel: 8
  script:
    - npm install
    - npm test
  artifacts:
    paths:
      - coverage/

deploy:
  stage: deploy
  script:
    - echo "deploying"
```

### What the patched output should look like:
```yaml
test:unit:
  image: node:20
  parallel: 4
  cache:
    key:
      files:
        - package-lock.json
    paths:
      - node_modules/
  script:
    - npm install
    - npm test
  artifacts:
    expire_in: 1 hour
    paths:
      - coverage/
  rules:
    - changes:
        - "**/*.{js,ts,yml,yaml,json}"
      when: always
    - when: never

test:integration:
  image: node:20
  parallel: 4
  cache:
    key:
      files:
        - package-lock.json
    paths:
      - node_modules/
  script:
    - npm install
    - npm test
  artifacts:
    expire_in: 1 hour
    paths:
      - coverage/
  rules:
    - changes:
        - "**/*.{js,ts,yml,yaml,json}"
      when: always
    - when: never

deploy:
  stage: deploy
  script:
    - echo "deploying"
```

---

## 6. README.md Requirements

The README must include:
- One-line description of what the agent does
- Setup instructions: clone, npm install, configure .env, register in GitLab Duo Agent Platform
- Link to the demo video (placeholder: `<!-- ADD YOUTUBE LINK -->`)
- Architecture section that explains the two-engine flow in plain text
- A note that the agent uses the Anthropic Claude API for all natural language output

---

*End of SPEC.md*