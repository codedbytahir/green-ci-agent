import { GitLabJob, GitLabPipeline, BehaviorFinding } from '../types';

function detectFlakyJobs(history: { pipeline: GitLabPipeline, jobs: GitLabJob[] }[]): BehaviorFinding[] {
    const jobStats: Record<string, { total: number; success: number }> = {};

    history.forEach(({ jobs }) => {
        jobs.forEach(job => {
            if (!jobStats[job.name]) jobStats[job.name] = { total: 0, success: 0 };
            jobStats[job.name].total++;
            if (job.status === 'success') {
                jobStats[job.name].success++;
            }
        });
    });

    const findings: BehaviorFinding[] = [];
    for (const jobName in jobStats) {
        const { total, success } = jobStats[jobName];
        if (total < 8) continue; // Not enough data

        const passRate = success / total;
        if (passRate > 0.15 && passRate < 0.85) {
            findings.push({
                type: 'flaky_job',
                jobName,
                severity: passRate < 0.5 ? 'high' : 'medium',
                data: { passRate: Number(passRate.toFixed(2)), sampledRuns: total, failedRuns: total - success }
            });
        }
    }
    return findings;
}

function detectDurationDegradation(history: { pipeline: GitLabPipeline, jobs: GitLabJob[] }[]): BehaviorFinding[] {
    if (history.length < 27) return [];

    const sortedHistory = history.sort((a, b) => new Date(b.pipeline.created_at).getTime() - new Date(a.pipeline.created_at).getTime());

    const recentRuns = sortedHistory.slice(0, 7);
    const baselineRuns = sortedHistory.slice(7, 27);

    const recentAvg = recentRuns.reduce((sum, h) => sum + h.pipeline.duration, 0) / recentRuns.length;
    const baselineAvg = baselineRuns.reduce((sum, h) => sum + h.pipeline.duration, 0) / baselineRuns.length;

    if (baselineAvg === 0) return [];

    const changePercent = ((recentAvg - baselineAvg) / baselineAvg) * 100;

    if (changePercent > 40) {
        return [{
            type: 'duration_degradation',
            severity: changePercent > 80 ? 'high' : 'medium',
            data: {
                currentAvgSeconds: Math.round(recentAvg),
                baselineAvgSeconds: Math.round(baselineAvg),
                changePercent: Math.round(changePercent)
            }
        }];
    }
    return [];
}


function detectRecurringFailures(currentJobs: GitLabJob[], history: { pipeline: GitLabPipeline, jobs: GitLabJob[] }[]): BehaviorFinding[] {
    if (history.length < 15) return [];
    const sampledHistory = history.slice(0, 15);

    const failedJobs = currentJobs.filter(j => j.status === 'failed');
    const findings: BehaviorFinding[] = [];

    failedJobs.forEach(failedJob => {
        let failCount = 0;
        sampledHistory.forEach(({ jobs }) => {
            const historyJob = jobs.find(j => j.name === failedJob.name);
            if (historyJob && historyJob.status === 'failed') {
                failCount++;
            }
        });

        if (failCount >= 4 && (failCount / 15) > 0.25) {
            findings.push({
                type: 'recurring_failure',
                jobName: failedJob.name,
                severity: failCount >= 7 ? 'high' : 'medium',
                data: { jobName: failedJob.name, failCount, sampledRuns: 15 }
            });
        }
    });

    return findings;
}

function detectBottleneckJobs(currentJobs: GitLabJob[]): BehaviorFinding[] {
    const totalDuration = currentJobs.reduce((sum, job) => sum + job.duration, 0);
    if (totalDuration === 0) return [];

    const findings: BehaviorFinding[] = [];
    currentJobs.forEach(job => {
        const share = job.duration / totalDuration;
        if (share > 0.55) {
            findings.push({
                type: 'bottleneck_job',
                jobName: job.name,
                severity: share > 0.70 ? 'high' : 'medium',
                data: {
                    jobName: job.name,
                    jobDurationSeconds: job.duration,
                    totalDurationSeconds: totalDuration,
                    sharePercent: Math.round(share * 100)
                }
            });
        }
    });
    return findings;
}

function detectAnomalySpike(currentPipeline: { duration: number }, history: { pipeline: GitLabPipeline, jobs: GitLabJob[] }[]): BehaviorFinding[] {
    if (history.length === 0) return [];
    const historicalAvg = history.reduce((sum, h) => sum + h.pipeline.duration, 0) / history.length;
    if (historicalAvg === 0) return [];

    const currentDuration = currentPipeline.duration;
    const ratio = currentDuration / historicalAvg;

    if (ratio > 1.8) {
        return [{
            type: 'anomaly_spike',
            severity: ratio > 2.5 ? 'high' : 'medium',
            data: {
                currentSeconds: currentDuration,
                historicalAvgSeconds: Math.round(historicalAvg),
                ratio: Number(ratio.toFixed(2))
            }
        }];
    }
    return [];
}

export function analyze(currentJobs: GitLabJob[], history: { pipeline: GitLabPipeline, jobs: GitLabJob[] }[]): BehaviorFinding[] {
    try {
        const currentPipelineDuration = currentJobs.reduce((sum, job) => sum + job.duration, 0);

        const findings = [
            ...detectFlakyJobs(history),
            ...detectDurationDegradation(history),
            ...detectRecurringFailures(currentJobs, history),
            ...detectBottleneckJobs(currentJobs),
            ...detectAnomalySpike({ duration: currentPipelineDuration }, history)
        ];
        return findings;
    } catch (error) {
        console.error("Error in Behavior Engine:", error);
        return [];
    }
}
