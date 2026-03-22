import { UnifiedReport, ClaudeReport } from './types';
import { ai_tool } from 'gitlab_duo_agent_platform';

const systemPrompt = `You are a CI/CD pipeline analyst embedded in a GitLab agent. 
You receive structured pipeline analysis data and write clear, developer-friendly reports.
Your tone is direct and helpful — like a senior engineer explaining something to a teammate.
Never use jargon without explaining it. Always quantify impact in minutes or percentages.
Write in Markdown. Keep the behavior summary under 120 words. Keep the waste summary under 120 words.
List exactly 3 action items. Write one MR title under 80 characters. Write the MR description in full Markdown.`;

function buildUserPrompt(report: UnifiedReport): string {
    return `Here is the pipeline analysis report. Write the summaries and MR content.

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
}

async function parseClaudeResponse(response: string): Promise<ClaudeReport> {
    try {
        return JSON.parse(response);
    } catch (error) {
        console.error("Failed to parse Claude's response:", error);
        // On failure, return a hardcoded fallback report
        return {
            behaviorSummary: "Analysis complete. Some pipeline behavior patterns were observed.",
            wasteSummary: "Potential waste detected. Some optimizations may be available.",
            actionItems: ["Review pipeline logs for details.", "Check .gitlab-ci.yml for optimization opportunities.", "Consult CI/CD documentation."],
            mrTitle: "Green CI: Pipeline Analysis",
            mrDescription: "Green CI has analyzed this pipeline and found opportunities for improvement."
        };
    }
}

export async function explain(report: UnifiedReport): Promise<ClaudeReport> {
    const userPrompt = buildUserPrompt(report);

    try {
        const response = await ai_tool.chat({
            model: 'claude-sonnet-4-20250514',
            system: systemPrompt,
            prompt: userPrompt,
            max_tokens: 1500,
        });

        if (response && response.content) {
            return await parseClaudeResponse(response.content);
        }

        throw new Error("Received empty response from AI tool");

    } catch (error) {
        console.error("Error calling AI tool, attempting retry...", error);

        // Retry once with a slightly more direct prompt
        try {
            const retryResponse = await ai_tool.chat({
                model: 'claude-sonnet-4-20250514',
                system: systemPrompt,
                prompt: userPrompt + "\n\nIMPORTANT: Respond ONLY with a valid JSON object.",
                max_tokens: 1500,
            });

            if (retryResponse && retryResponse.content) {
                return await parseClaudeResponse(retryResponse.content);
            }
            throw new Error("Received empty response on retry");

        } catch (retryError) {
            console.error("AI tool retry failed. Using fallback report.", retryError);
            return await parseClaudeResponse(""); // Will trigger fallback
        }
    }
}
