declare module 'gitlab_duo_agent_platform' {
    export const ai_tool: {
        chat: (options: { model: string; system: string; prompt: string; max_tokens: number; }) => Promise<{ content: string }>;
    };
    export const gitlab_api: {
        post: (path: string, body: any) => Promise<any>;
        put: (path: string, body: any) => Promise<any>;
    };
}
