import { createDemoPasswordHash } from "../services/demoAuth.js";

const customerId = process.argv[2];
const envNames: Record<string, string> = {
  alice: "DEMO_ALICE_PASSWORD_HASH",
  jordan: "DEMO_JORDAN_PASSWORD_HASH",
  sam: "DEMO_SAM_PASSWORD_HASH",
};
const envName = customerId ? envNames[customerId] : undefined;

if (!envName || !process.stdin.isTTY || !process.stdin.setRawMode) {
  process.stderr.write("Usage: node dist/scripts/generateDemoPasswordHash.js <alice|jordan|sam> (run in an interactive terminal)\n");
  process.exit(2);
}

process.stdout.write(`Enter password for ${customerId} (input hidden): `);
process.stdin.setRawMode(true);
process.stdin.resume();
let password = "";
process.stdin.on("data", (data: Buffer) => {
  for (const char of data.toString("utf8")) {
    if (char === "\u0003") {
      password = "";
      process.stdout.write("\nCancelled.\n");
      process.exit(130);
    }
    if (char === "\r" || char === "\n") {
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write("\n");
      if (password.length < 12) {
        password = "";
        process.stderr.write("Use a demo password with at least 12 characters.\n");
        process.exit(2);
      }
      const hash = createDemoPasswordHash(password);
      password = "";
      process.stdout.write(`${envName}=${hash}\n`);
      process.exit(0);
    }
    if (char === "\u007f" || char === "\b") password = password.slice(0, -1);
    else if (char >= " ") password += char;
  }
});
