import { BehaviorFinding, WasteFinding, UnifiedReport, GitLabJob } from './types';

function calculateBehaviorScore(findings: BehaviorFinding[]): number {
    let score = 100;
    const weights = { high: 25, medium: 15, low: 8 };
    findings.forEach(f => {
        score -= weights[f.severity];
    });
    return Math.max(0, score);
}

function calculateWasteScore(findings: WasteFinding[]): number {
    let score = 100;
    const weights = { high: 30, medium: 20, low: 10 };
    findings.forEach(f => {
        score -= weights[f.severity];
    });
    return Math.max(0, score);
}

function getEstimatedSavedSeconds(wasteFindings: WasteFinding[]): number {
    return wasteFindings.reduce((total, finding) => {
        if (finding.hasFix && finding.data.estimatedWastedSeconds) {
            return total + Number(finding.data.estimatedWastedSeconds);
        }
        return total;
    }, 0);
}

interface AggregatorInput {
    pipelineId: number;
    projectId: number;
    branch: string;
    behaviorFindings: BehaviorFinding[];
    wasteFindings: WasteFinding[];
    currentJobs: GitLabJob[];
    changedFiles: string[];
}

export function build(input: AggregatorInput): UnifiedReport {
    const behaviorScore = calculateBehaviorScore(input.behaviorFindings);
    const wasteScore = calculateWasteScore(input.wasteFindings);
    const estimatedSavedSeconds = getEstimatedSavedSeconds(input.wasteFindings);

    const fixes = input.wasteFindings
        .filter(f => f.hasFix && f.fix)
        .map(f => f.fix!);

    return {
        pipelineId: input.pipelineId,
        projectId: input.projectId,
        branch: input.branch,
        behaviorScore,
        wasteScore,
        behaviorFindings: input.behaviorFindings,
        wasteFindings: input.wasteFindings,
        fixes,
        estimatedSavedSeconds,
        changedFiles: input.changedFiles,
    };
}
