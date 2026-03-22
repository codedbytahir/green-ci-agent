import { GitLabPipeline, GitLabJob } from './types';

const GITLAB_TOKEN = process.env.GITLAB_TOKEN;
const GITLAB_URL = process.env.GITLAB_URL;
const HISTORY_RUNS = Number(process.env.HISTORY_RUNS) || 30;

async function apiFetch(path: string): Promise<any> {
    const url = `${GITLAB_URL}/api/v4${path}`;
    const headers = {
        'Authorization': `Bearer ${GITLAB_TOKEN}`,
        'Content-Type': 'application/json',
    };

    const response = await fetch(url, { headers });

    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`GitLab API request failed for ${path}: ${response.status} ${errorText}`);
    }

    if (response.headers.get('x-next-page')) {
        // Simple implementation: for now, we assume 100 per page is enough and don't paginate
        console.warn(`Warning: Pagination required for ${path}, but not implemented. Data may be incomplete.`);
    }

    return response.json();
}

export async function getJobs(projectId: number, pipelineId: number): Promise<GitLabJob[]> {
    return apiFetch(`/projects/${projectId}/pipelines/${pipelineId}/jobs?per_page=100`);
}

export async function getHistory(projectId: number, branch: string): Promise<{ pipeline: GitLabPipeline, jobs: GitLabJob[] }[]> {
    const pipelines: GitLabPipeline[] = await apiFetch(`/projects/${projectId}/pipelines?ref=${branch}&per_page=${HISTORY_RUNS}&sort=desc`);

    const historyData = await Promise.all(
        pipelines.map(async (pipeline) => {
            try {
                const jobs = await getJobs(projectId, pipeline.id);
                return { pipeline, jobs };
            } catch (error) {
                console.error(`Failed to fetch jobs for historical pipeline ${pipeline.id}:`, error);
                return null;
            }
        })
    );

    return historyData.filter(item => item !== null) as { pipeline: GitLabPipeline, jobs: GitLabJob[] }[];
}

export async function getCIYaml(projectId: number, ref: string): Promise<string> {
    const response = await apiFetch(`/projects/${projectId}/repository/files/.gitlab-ci.yml?ref=${ref}`);
    if (!response.content) {
        throw new Error('.gitlab-ci.yml not found or is empty');
    }
    return Buffer.from(response.content, 'base64').toString('utf8');
}

export async function getChangedFiles(projectId: number, sha: string): Promise<string[]> {
    const diffs = await apiFetch(`/projects/${projectId}/repository/commits/${sha}/diff`);
    return diffs.map((diff: any) => diff.new_path);
}
