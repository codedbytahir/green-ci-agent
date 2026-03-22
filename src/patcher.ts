import * as yaml from 'js-yaml';
import { YAMLFix } from './types';

export function apply(ciYamlContent: string, fixes: YAMLFix[]): string {
    let ciConfig: any;
    try {
        ciConfig = yaml.load(ciYamlContent);
        if (typeof ciConfig !== 'object' || ciConfig === null) {
            throw new Error("Invalid .gitlab-ci.yml format");
        }
    } catch (e) {
        console.error("Failed to parse .gitlab-ci.yml:", e);
        return ciYamlContent; // Return original content on parsing error
    }

    fixes.forEach(fix => {
        try {
            if (fix.operation === 'add_cache') {
                if (ciConfig[fix.targetJob] && !ciConfig[fix.targetJob].cache) {
                    ciConfig[fix.targetJob] = { ...ciConfig[fix.targetJob], ...fix.patch };
                }
            } else if (fix.operation === 'add_rules_changes') {
                 // Apply to all jobs in test, build, deploy stages, not just one.
                Object.keys(ciConfig).forEach(jobName => {
                    const job = ciConfig[jobName];
                    if (job && (job.stage === 'test' || job.stage === 'build' || job.stage === 'deploy')) {
                        if (job.rules) {
                            // Prepend to existing rules
                            job.rules = [...(fix.patch as any).rules, ...job.rules];
                        } else {
                            job.rules = (fix.patch as any).rules;
                        }
                    }
                });
            } else if (fix.operation === 'reduce_parallel') {
                 if (ciConfig[fix.targetJob]) {
                    ciConfig[fix.targetJob].parallel = (fix.patch as any).parallel;
                }
            } else if (fix.operation === 'add_artifact_expiry') {
                if (ciConfig[fix.targetJob] && ciConfig[fix.targetJob].artifacts) {
                    ciConfig[fix.targetJob].artifacts = { ...ciConfig[fix.targetJob].artifacts, ...(fix.patch as any).artifacts };
                }
            }
        } catch (error) {
            console.error(`Skipping fix due to error: ${JSON.stringify(fix)}`, error);
        }
    });

    return yaml.dump(ciConfig, { lineWidth: 120, noRefs: true });
}
