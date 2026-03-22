# Green CI Agent

A GitLab Duo custom agent that automatically monitors CI/CD pipeline behavior and eliminates compute waste — then explains everything in plain English.

<!-- ADD YOUTUBE LINK -->

## Architecture

This agent uses a two-engine approach to analyze pipeline data:
1.  **Behavior Engine:** Detects long-term patterns like flaky jobs, performance degradation, and recurring failures.
2.  **Waste Engine:** Analyzes each pipeline run for immediate waste, such as missing caches or unnecessary jobs.

The findings are aggregated and passed to the Anthropic Claude API via GitLab's built-in AI tools to generate a human-readable report and, if necessary, an auto-fix merge request.

## Setup

1.  **Clone the repository:**
    ```bash
    git clone <repository_url>
    cd green-ci-agent
    ```

2.  **Install dependencies:**
    ```bash
    npm install
    ```

3.  **Configure environment variables:**
    Create a `.env` file by copying the example:
    ```bash
    cp .env.example .env
    ```
    Edit `.env` and fill in the required values:
    - `GITLAB_TOKEN`: A GitLab personal access token with `api`, `read_api`, and `write_repository` scopes.
    - `GITLAB_URL`: The URL of your GitLab instance (e.g., `https://gitlab.com`).

4.  **Register the agent:**
    Follow the GitLab Duo Agent Platform documentation to register `agent-flow.yaml` in your GitLab project.
