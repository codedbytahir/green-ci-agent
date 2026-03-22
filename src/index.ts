// Placeholder for a real event from GitLab Duo Agent Platform
import { PipelineEvent } from './types';
import * as fetcher from './fetcher';
import * as behaviorEngine from './engines/behavior';
import * as wasteEngine from './engines/waste';
import * as aggregator from './aggregator';
import * as claudeExplainer from './claude';
import * as commentPoster from './output/comment';
import * as mrCreator from './output/mr';
import * as patcher from './patcher';

// Load and validate environment variables
import * as dotenv from 'dotenv';
dotenv.config();

const {
    WASTE_SCORE_THRESHOLD = '30',
    BEHAVIOR_MIN_RUNS = '5',
    HISTORY_RUNS = '30'
} = process.env;


export async function handler(event: PipelineEvent): Promise<void> {
  const { projectId, pipelineId, branch, sha } = event;

  // 1. Fetch all data
  console.log(`Fetching data for pipeline #${pipelineId}...`);
  const [currentJobs, history, ciYaml, changedFiles] = await Promise.all([
      fetcher.getJobs(projectId, pipelineId),
      fetcher.getHistory(projectId, branch),
      fetcher.getCIYaml(projectId, sha),
      fetcher.getChangedFiles(projectId, sha)
  ]);

  // 2. Run both engines in parallel
  console.log('Running analysis engines...');
  const [behaviorFindings, wasteFindings] = await Promise.all([
    history.length >= Number(BEHAVIOR_MIN_RUNS)
      ? behaviorEngine.analyze(currentJobs, history)
      : Promise.resolve([]),
    wasteEngine.analyze(currentJobs, ciYaml, changedFiles)
  ]);

  // 3. Silent exit if nothing found
  if (behaviorFindings.length === 0 && wasteFindings.length === 0) {
    console.log('No significant findings. Exiting.');
    return;
  }

  // 4. Aggregate
  console.log('Aggregating findings...');
  const report = aggregator.build({
    pipelineId, projectId, branch,
    behaviorFindings, wasteFindings,
    currentJobs, changedFiles
  });

  // 5. Get Claude's explanation
  console.log("Getting Claude's explanation...");
  const claudeReport = await claudeExplainer.explain(report);

  // 6. Post comment (always)
  console.log('Posting comment...');
  await commentPoster.post(projectId, pipelineId, claudeReport, report);

  // 7. Open MR (only if waste fixes exist and score is below threshold)
  if (report.fixes.length > 0 && report.wasteScore < Number(WASTE_SCORE_THRESHOLD)) {
    console.log('Creating auto-fix MR...');
    const patchedYaml = patcher.apply(ciYaml, report.fixes);
    await mrCreator.create(projectId, pipelineId, branch, patchedYaml, claudeReport);
  }

  console.log('Agent run completed.');
}
