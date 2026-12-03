import { NextRequest, NextResponse } from "next/server";
import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs/promises";
import path from "path";
import { resolveEndpoint, DEFAULT_AWS_REGION } from "@/lib/floci-client";

export const dynamic = "force-dynamic";

const execFileAsync = promisify(execFile);
const CWD_MARKER = "__FLOCI_CWD__:";
const DEFAULT_SANDBOX_IMAGE =
  process.env.CLOUDSHELL_IMAGE || "ghcr.io/therealsocialproject/floci-ui:latest";

let dockerAvailableCache: { checkedAt: number; available: boolean } | null = null;

async function isDockerAvailable(): Promise<boolean> {
  const now = Date.now();
  if (dockerAvailableCache && now - dockerAvailableCache.checkedAt < 30_000) {
    return dockerAvailableCache.available;
  }
  try {
    await execFileAsync("docker", ["info", "--format", "{{.ServerVersion}}"], {
      timeout: 3000,
    });
    dockerAvailableCache = { checkedAt: now, available: true };
    return true;
  } catch {
    dockerAvailableCache = { checkedAt: now, available: false };
    return false;
  }
}

function sanitizeSlug(raw?: string): string {
  const cleaned = (raw || "default")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return cleaned || "default";
}

async function ensureSandboxContainer(
  containerName: string,
  envSlug: string
): Promise<void> {
  try {
    const { stdout } = await execFileAsync(
      "docker",
      ["inspect", "-f", "{{.State.Running}}", containerName],
      { timeout: 5000 }
    );
    if (stdout.trim() === "true") return;
    await execFileAsync("docker", ["start", containerName], { timeout: 10000 });
    return;
  } catch {
    // Container does not exist yet — create a fresh isolated Linux sandbox
  }

  await execFileAsync(
    "docker",
    [
      "run",
      "-d",
      "--name",
      containerName,
      "--hostname",
      `${envSlug}-shell`,
      "--label",
      "floci.cloudshell=true",
      "--label",
      `floci.cloudshell.env=${envSlug}`,
      "--memory",
      "512m",
      "--cpus",
      "1",
      "--restart",
      "unless-stopped",
      "--workdir",
      "/home/cloudshell",
      "--entrypoint",
      "/bin/sleep",
      DEFAULT_SANDBOX_IMAGE,
      "infinity",
    ],
    { timeout: 25000 }
  );
}

function buildWrappedScript(userCommand: string): string {
  // Convenience helpers for Floci endpoints alongside full native bash/Linux/AWS CLI
  const prelude = `
health() {
  if command -v jq >/dev/null 2>&1; then
    curl -sS "$FLOCI_ENDPOINT/_localstack/health" | jq .
  else
    curl -sS "$FLOCI_ENDPOINT/_localstack/health"
  fi
}
info() {
  if command -v jq >/dev/null 2>&1; then
    curl -sS "$FLOCI_ENDPOINT/_floci/info" | jq .
  else
    curl -sS "$FLOCI_ENDPOINT/_floci/info"
  fi
}
services() {
  if command -v jq >/dev/null 2>&1; then
    curl -sS "$FLOCI_ENDPOINT/_localstack/health" | jq -r '.services | to_entries[] | "\\(.key): \\(.value)"'
  else
    curl -sS "$FLOCI_ENDPOINT/_localstack/health"
  fi
}
help() {
  cat <<'EOF'
Floci CloudShell — Real Linux Container Shell

This is a real bash environment pre-configured for the active Floci endpoint:
  AWS_ENDPOINT_URL=$AWS_ENDPOINT_URL
  AWS_DEFAULT_REGION=$AWS_DEFAULT_REGION
  FLOCI_ENV=$FLOCI_ENV ($FLOCI_PROVIDER)

Built-in Linux & Cloud tools:
  bash, ls, pwd, cd, cat, grep, curl, jq, git, python3, aws (AWS CLI)

Quick shortcuts:
  health                          Check Floci /_localstack/health
  info                            Inspect Floci /_floci/info
  services                        List running Floci services
  aws sts get-caller-identity     Verify emulator identity
  aws s3 ls                       List buckets
  aws ec2 describe-instances      List compute instances
  clear                           Clear terminal output
EOF
}
`;

  // Run user command in the same shell so `cd` persists into `pwd` capture
  return `${prelude}
eval ${JSON.stringify(userCommand)}
__floci_rc=$?
printf '\\n${CWD_MARKER}%s\\n' "$(pwd)"
exit $__floci_rc
`;
}

function parseOutputAndCwd(
  stdout: string,
  stderr: string,
  fallbackCwd: string
): { output: string; cwd: string } {
  let cwd = fallbackCwd;
  let cleanStdout = stdout;
  const markerIdx = stdout.lastIndexOf(CWD_MARKER);
  if (markerIdx !== -1) {
    const after = stdout.slice(markerIdx + CWD_MARKER.length).trim();
    const firstLine = after.split(/\r?\n/)[0]?.trim();
    if (firstLine) cwd = firstLine;
    cleanStdout = stdout.slice(0, markerIdx).replace(/\r?\n$/, "");
  }

  const combined = [cleanStdout, stderr.trim()].filter(Boolean).join("\n");
  return { output: combined || "(no output)", cwd };
}

export async function POST(req: NextRequest) {
  const start = Date.now();
  try {
    const body = await req.json();
    const rawCommand = String(body.command || "").trim();
    const endpoint = resolveEndpoint(body.endpoint);
    const envSlug = sanitizeSlug(body.envId || body.envName || endpoint);
    const envName = String(body.envName || envSlug);
    const provider = String(body.provider || "aws");
    const reset = Boolean(body.reset);

    const dockerReady = await isDockerAvailable();
    const containerName = `floci-cloudshell-${envSlug}`;
    const defaultHome = dockerReady
      ? "/home/cloudshell"
      : path.join("/tmp/floci-cloudshell", envSlug);

    if (reset) {
      if (dockerReady) {
        try {
          await execFileAsync("docker", ["rm", "-f", containerName], {
            timeout: 10000,
          });
        } catch {
          // Ignore if not found
        }
        await ensureSandboxContainer(containerName, envSlug);
        return NextResponse.json({
          output: `Recreated isolated CloudShell container "${containerName}" for ${envName}.`,
          exitCode: 0,
          durationMs: Date.now() - start,
          cwd: defaultHome,
          homeDir: defaultHome,
          mode: "docker",
          containerName,
        });
      } else {
        await fs.rm(defaultHome, { recursive: true, force: true });
        await fs.mkdir(defaultHome, { recursive: true });
        return NextResponse.json({
          output: `Reset local CloudShell workspace "${defaultHome}" for ${envName}.`,
          exitCode: 0,
          durationMs: Date.now() - start,
          cwd: defaultHome,
          homeDir: defaultHome,
          mode: "local",
          containerName: null,
        });
      }
    }

    if (!rawCommand) {
      return NextResponse.json({
        output: "",
        exitCode: 0,
        durationMs: 0,
        cwd: body.cwd || defaultHome,
        homeDir: defaultHome,
        mode: dockerReady ? "docker" : "local",
        containerName: dockerReady ? containerName : null,
      });
    }

    const requestedCwd =
      typeof body.cwd === "string" && body.cwd.startsWith("/")
        ? body.cwd
        : defaultHome;

    const envVars: Record<string, string> = {
      AWS_ENDPOINT_URL: endpoint,
      AWS_ACCESS_KEY_ID: "test",
      AWS_SECRET_ACCESS_KEY: "test",
      AWS_DEFAULT_REGION: DEFAULT_AWS_REGION,
      AWS_PAGER: "",
      FLOCI_ENDPOINT: endpoint,
      FLOCI_ENV: envName,
      FLOCI_PROVIDER: provider,
      HOME: defaultHome,
      TERM: "xterm-256color",
    };

    const script = buildWrappedScript(rawCommand);

    let stdout = "";
    let stderr = "";
    let exitCode = 0;

    if (dockerReady) {
      await ensureSandboxContainer(containerName, envSlug);
      const args = ["exec", "-w", requestedCwd];
      for (const [k, v] of Object.entries(envVars)) {
        args.push("-e", `${k}=${v}`);
      }
      args.push(containerName, "/bin/bash", "-c", script);

      try {
        const res = await execFileAsync("docker", args, {
          timeout: 30_000,
          maxBuffer: 1024 * 1024,
        });
        stdout = res.stdout || "";
        stderr = res.stderr || "";
      } catch (err: any) {
        stdout = err.stdout || "";
        stderr = err.stderr || err.message || "Command failed";
        exitCode = typeof err.code === "number" ? err.code : 1;
      }
    } else {
      await fs.mkdir(defaultHome, { recursive: true });
      const safeCwd = requestedCwd.startsWith(defaultHome)
        ? requestedCwd
        : defaultHome;
      await fs.mkdir(safeCwd, { recursive: true }).catch(() => {});

      try {
        const res = await execFileAsync("/bin/bash", ["-c", script], {
          cwd: safeCwd,
          env: { ...process.env, ...envVars },
          timeout: 30_000,
          maxBuffer: 1024 * 1024,
        });
        stdout = res.stdout || "";
        stderr = res.stderr || "";
      } catch (err: any) {
        stdout = err.stdout || "";
        stderr = err.stderr || err.message || "Command failed";
        exitCode = typeof err.code === "number" ? err.code : 1;
      }
    }

    const parsed = parseOutputAndCwd(stdout, stderr, requestedCwd);

    return NextResponse.json({
      output: parsed.output,
      exitCode,
      durationMs: Date.now() - start,
      cwd: parsed.cwd,
      homeDir: defaultHome,
      mode: dockerReady ? "docker" : "local",
      containerName: dockerReady ? containerName : null,
    });
  } catch (err: any) {
    return NextResponse.json(
      {
        output: `CloudShell error: ${err?.message || String(err)}`,
        exitCode: 1,
        durationMs: Date.now() - start,
      },
      { status: 500 }
    );
  }
}
