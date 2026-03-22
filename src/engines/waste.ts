import { GitLabJob, WasteFinding, YAMLFix } from '../types';
import * as yaml from 'js-yaml';

function detectMissingCache(jobs: GitLabJob[], ciYamlContent: string): WasteFinding[] {
    const findings: WasteFinding[] = [];
    const packageManagerSignatures = ['npm install', 'npm ci', 'yarn install', 'pip install', 'bundle install', 'composer install'];
    
    try {
        const ciConfig = yaml.load(ciYamlContent) as any;
        if (!ciConfig) return [];

        for (const jobName in ciConfig) {
            const jobConfig = ciConfig[jobName];
            if (typeof jobConfig !== 'object' || !jobConfig || !jobConfig.script) continue;

            const scriptContent = Array.isArray(jobConfig.script) ? jobConfig.script.join('\n') : String(jobConfig.script);
            const usesPackageManager = packageManagerSignatures.some(sig => scriptContent.includes(sig));

            if (usesPackageManager && !jobConfig.cache) {
                let fix: YAMLFix | undefined;
                let patch: Record<string, unknown> | undefined;

                if (scriptContent.includes('npm') || scriptContent.includes('yarn')) {
                    patch = { cache: { key: { files: ['package-lock.json'] }, paths: ['node_modules/'] } };
                } else if (scriptContent.includes('pip')) {
                    patch = { cache: { key: { files: ['requirements.txt'] }, paths: ['.pip-cache/'] } };
                } else if (scriptContent.includes('bundle')) {
                    patch = { cache: { key: { files: ['Gemfile.lock'] }, paths: ['vendor/bundle/'] } };
                }

                if (patch) {
                    fix = { operation: 'add_cache', targetJob: jobName, patch };
                }

                findings.push({
                    type: 'missing_cache',
                    jobName,
                    severity: 'high',
                    data: {},
                    hasFix: !!fix,
                    fix: fix,
                });
            }
        }
    } catch (e) {
        console.error("Error parsing .gitlab-ci.yml in detectMissingCache:", e);
    }
    
    return findings;
}

function detectDocsOnlyTrigger(jobs: GitLabJob[], changedFiles: string[]): WasteFinding[] {
    const docsExtensions = ['.md', '.txt', '.rst', '.png', '.jpg', '.svg', '.gif', '.pdf'];
    const allDocsOnly = changedFiles.length > 0 && changedFiles.every(f => docsExtensions.some(ext => f.endsWith(ext)));

    if (allDocsOnly && jobs.length > 2) {
        const patch = {
            rules: [
                { changes: ["**/*.{js,ts,py,rb,go,java,cs,cpp,c,h,yml,yaml,json,toml}"], when: 'always' },
                { when: 'never' }
            ]
        };
        const fix: YAMLFix = { operation: 'add_rules_changes', targetJob: '*', patch };

        return [{
            type: 'docs_only_trigger',
            severity: 'high',
            data: { changedFiles: changedFiles.join(', ') },
            hasFix: true,
            fix,
        }];
    }
    return [];
}

function detectOverParallelization(jobs: GitLabJob[], ciYamlContent: string): WasteFinding[] {
    // This requires historical data not available here.
    // A full implementation would need access to past job durations.
    // Returning empty for now.
    return [];
}

function detectRedundantTests(jobs: GitLabJob[]): WasteFinding[] {
    const scriptMap: Record<string, string[]> = {};
    jobs.forEach(job => {
        const job_details = job as any;
        if (job_details.script) {
            const scriptKey = JSON.stringify(job_details.script);
            if (!scriptMap[scriptKey]) scriptMap[scriptKey] = [];
            scriptMap[scriptKey].push(job.name);
        }
    });

    const findings: WasteFinding[] = [];
    for (const key in scriptMap) {
        if (scriptMap[key].length > 1) {
            findings.push({
                type: 'redundant_tests',
                severity: 'medium',
                data: { duplicateJobNames: scriptMap[key].join(', '), count: scriptMap[key].length },
                hasFix: false,
            });
        }
    }
    return findings;
}

function detectArtifactBloat(jobs: GitLabJob[]): WasteFinding[] {
    const findings: WasteFinding[] = [];
    jobs.forEach(job => {
        const totalArtifactSize = job.artifacts.reduce((sum, art) => sum + art.size, 0);
        const hasExpiry = job.artifacts.some(a => a.expire_at !== null);

        if (totalArtifactSize > 100_000_000 && !hasExpiry) {
            const fix: YAMLFix = {
                operation: 'add_artifact_expiry',
                targetJob: job.name,
                patch: { artifacts: { expire_in: '1 hour' } }
            };
            findings.push({
                type: 'artifact_bloat',
                jobName: job.name,
                severity: 'medium',
                data: { jobName: job.name, totalArtifactSizeMB: Math.round(totalArtifactSize / 1_000_000) },
                hasFix: true,
                fix,
            });
        }
    });
    return findings;
}


export function analyze(currentJobs: GitLabJob[], ciYamlContent: string, changedFiles: string[]): WasteFinding[] {
    try {
        const findings = [
            ...detectMissingCache(currentJobs, ciYamlContent),
            ...detectDocsOnlyTrigger(currentJobs, changedFiles),
            ...detectOverParallelization(currentJobs, ciYamlContent),
            ...detectRedundantTests(currentJobs),
            ...detectArtifactBloat(currentJobs),
        ];
        return findings;
    } catch (error) {
        console.error("Error in Waste Engine:", error);
        return [];
    }
}
