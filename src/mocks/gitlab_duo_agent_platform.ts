export const ai_tool = {
    chat: async (options: { model: string; system: string; prompt: string; max_tokens: number; }) => {
        console.log('--- MOCK: ai_tool.chat called with:', options.model);
        return { content: JSON.stringify({
            behaviorSummary: "Mocked behavior summary.",
            wasteSummary: "Mocked waste summary.",
            actionItems: ["Mocked action item 1.", "Mocked action item 2.", "Mocked action item 3."],
            mrTitle: "Mocked Green CI MR",
            mrDescription: "Mocked MR description."
        }) };
    }
};

export const gitlab_api = {
    post: async (path: string, body: any) => {
        console.log(`--- MOCK: gitlab_api.post called for path ${path} with body:`, body);
        return { status: 200, data: { web_url: 'https://mock.gitlab.com/mr/1' } };
    },
    put: async (path: string, body: any) => {
        console.log(`--- MOCK: gitlab_api.put called for path ${path}`);
        return { status: 200, data: {} };
    }
};
