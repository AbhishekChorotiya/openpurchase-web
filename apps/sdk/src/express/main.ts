// Entry of the express frame (`express.html`, served from the SDK origin).
import { parseBootParams } from "../shared/protocol/boot-params.js";
import { startExpress } from "./start-express.js";

const boot = parseBootParams(location.hash);
if (boot?.runtime === "express") void startExpress(boot);
