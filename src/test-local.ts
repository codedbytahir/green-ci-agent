import 'dotenv/config';
import * as behaviorEngine from './engines/behavior';
import * as wasteEngine from './engines/waste';
import { GitLabJob, GitLabPipeline, BehaviorFinding, WasteFinding } from './types';

function createMockPipelineHistory(): { pipeline: GitLabPipeline, jobs: GitLabJob[] }[] {
    const history: { pipeline: GitLabPipeline, jobs: GitLabJob[] }[] = [];
    for (let i = 0; i < 30; i++) {
        const pipelineDuration = 200 + (i * 5); // duration degradation
        const jobSuccess = (i % 4 !== 0); // flaky job (fails every 4th run)

        const pipeline: GitLabPipeline = {
            id: 1000 + i,
            status: 'success',
            duration: pipelineDuration,
            created_at: new Date(Date.now() - (30 - i) * 24 * 60 * 60 * 1000).toISOString(),
            ref: 'main',
            sha: `commit-${i}`
        };

        const jobs: GitLabJob[] = [
            { id: 2000 + i, name: 'flaky-test-job', status: jobSuccess ? 'success' : 'failed', duration: 50, stage: 'test', allow_failure: false, artifacts: [], runner: {description: ''}, cache: [] },
            { id: 2001 + i, name: 'stable-job', status: 'success', duration: 150 + (i*5), stage: 'build', allow_failure: false, artifacts: [], runner: {description: ''}, cache: [] }
        ];
        history.push({ pipeline, jobs });
    }
    return history;
}

function testBehavior() {
    console.log('--- Testing Behavior Engine ---');
    const history = createMockPipelineHistory();
    const currentJobs = history[29].jobs;
    const findings = behaviorEngine.analyze(currentJobs, history);

    console.log('Behavior Findings:', JSON.stringify(findings, null, 2));
}

function testWaste() {
    console.log('\n--- Testing Waste Engine ---');
    const ciYamlContent = `
test:unit:
  image: node:20
  script:
    - npm install
    - npm test
test:docs-only:
  script:
    - echo "docs"
parallel-job:
  parallel: 6
  script:
    - sleep 45
`;
    const changedFiles = ['README.md', 'docs/guide.md'];
    const currentJobs: GitLabJob[] = [
        { id: 3000, name: 'test:unit', status: 'success', duration: 120, stage: 'test', allow_failure: false, artifacts: [], runner: {description: ''}, cache: [] },
        { id: 3001, name: 'test:docs-only', status: 'success', duration: 10, stage: 'test', allow_failure: false, artifacts: [], runner: {description: ''}, cache: [] },
        { id: 3002, name: 'parallel-job', status: 'success', duration: 45, stage: 'test', allow_failure: false, artifacts: [], runner: {description: ''}, cache: [] },
    ];
    const findings = wasteEngine.analyze(currentJobs, ciYamlContent, changedFiles);
    console.log('Waste Findings:', JSON.stringify(findings, null, 2));
}

function runLocalTests() {
    console.log('--- Running Local Agent Tests ---');
    testBehavior();
    testWaste();
    console.log('\n--- Local Tests Done! ---');
}

runLocalTests();
