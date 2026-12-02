import { sampleHome } from "../tests/fixtures/appHomeSample.js";

process.stdout.write(`${JSON.stringify(sampleHome(), null, 2)}\n`);
