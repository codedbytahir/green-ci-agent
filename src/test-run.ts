import 'dotenv/config';
import { run } from './index';
import { PipelineEvent } from './types';

// NOTE: You must run at least one pipeline in your GitLab project
// and then update the placeholder values below.
const projectId = 3472737;
const pipelineId = 2400706544;
const sha = "a28888488f47a5ee250906d2587f24d822717dd9";

const event: PipelineEvent = {
    projectId,
    pipelineId,
    branch: 'main',
    sha,
};

async function testReal() {
    console.log("Starting Green CI Agent real test...");
    try {
        await run(event);
        console.log("Done!");
    } catch (error) {
        console.error("Test run failed with error:");
        console.error(error);
        process.exit(1);
    }
}

testReal();
