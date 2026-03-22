import { ClaudeReport } from '../types';
import { gitlab_api } from 'gitlab_duo_agent_platform';

export async function create(
    projectId: number,
    pipelineId: number,
    sourceBranch: string,
    patchedYaml: string,
    claudeReport: ClaudeReport
): Promise<void> {

    const branchName = `green-ci/pipeline-${pipelineId}-fixes`;

    try {
        // 1. Create branch
        await gitlab_api.post(`/projects/${projectId}/repository/branches`, {
            branch: branchName,
            ref: sourceBranch
        });
        console.log(`Branch ${branchName} created.`);
    } catch (error: any) {
        if (error.response && error.response.status === 400 && error.response.data.message.includes('Branch already exists')) {
            console.log(`Branch ${branchName} already exists. Continuing...`);
        } else {
            console.error('Error creating branch:', error.response ? error.response.data : error.message);
            throw error;
        }
    }

    try {
        // 2. Commit the patched file
        // Note: GitLab API for file updates expects the file path in the URL
        const filePath = '.gitlab-ci.yml';
        await gitlab_api.put(`/projects/${projectId}/repository/files/${encodeURIComponent(filePath)}`, {
            branch: branchName,
            content: patchedYaml,
            commit_message: 'Green CI: apply pipeline optimizations'
        });
        console.log(`Patched .gitlab-ci.yml committed to ${branchName}.`);

    } catch (error: any) {
        console.error('Error committing file:', error.response ? error.response.data : error.message);
        throw error;
    }

    try {
        // 3. Create MR
        await gitlab_api.post(`/projects/${projectId}/merge_requests`, {
            source_branch: branchName,
            target_branch: sourceBranch,
            title: claudeReport.mrTitle,
            description: claudeReport.mrDescription,
            labels: 'green-ci'
        });
        console.log('Merge request created.');

    } catch (error: any) {
        console.error('Error creating merge request:', error.response ? error.response.data : error.message);
        throw error;
    }
}
