import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HOST: z.string().min(1).default("127.0.0.1"),
  HINDSIGHT_BASE_URL: z.string().url().default("https://api.hindsight.ai"),
  HINDSIGHT_API_KEY: z.string().min(1).optional(),
  GROQ_API_KEY: z.string().min(1).optional(),
  GROQ_MODEL: z.string().min(1).default("llama-3.3-70b-versatile"),
  GROQ_VISION_MODEL: z.string().min(1).default("meta-llama/llama-4-scout-17b-16e-instruct"),
  DATABASE_PATH: z.string().min(1).optional(),
  APP_ORIGIN: z.string().url().default("http://localhost:5173"),
  DEMO_ALICE_PASSWORD_HASH: z.string().regex(/^[a-f\d]{32}:[a-f\d]{128}$/i).optional(),
  DEMO_JORDAN_PASSWORD_HASH: z.string().regex(/^[a-f\d]{32}:[a-f\d]{128}$/i).optional(),
  DEMO_SAM_PASSWORD_HASH: z.string().regex(/^[a-f\d]{32}:[a-f\d]{128}$/i).optional(),
  DEMO_SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(12),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error("Invalid server environment configuration:", parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
