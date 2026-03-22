import { ClaudeReport, UnifiedReport } from '../types';
import { gitlab_api } from 'gitlab_duo_agent_platform';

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

export async function post(
    projectId: number,
    pipelineId: number,
    claudeReport: ClaudeReport,
    report: UnifiedReport
): Promise<void> {

    const body = buildCommentBody(claudeReport, report);

    try {
        await gitlab_api.post(`/projects/${projectId}/pipelines/${pipelineId}/notes`, { body });
        console.log(`Comment posted to pipeline #${pipelineId}`);
    } catch (error: any) {
        console.error("Failed to post comment to pipeline:", error.response ? error.response.data : error.message);
        throw error; // Re-throw to indicate failure
    }
}
