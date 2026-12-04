"use client";

import React, { useState, useEffect, useRef } from "react";
import {
  Terminal,
  X,
  Maximize2,
  Minimize2,
  Trash2,
  Copy,
  Check,
  Play,
  Loader2,
  RotateCcw,
  Box,
} from "lucide-react";
import { useEndpoint } from "./EndpointProvider";
import { useCloudTheme } from "./CloudThemeContext";

interface ShellEntry {
  id: number;
  command: string;
  output: string;
  exitCode: number;
  durationMs: number;
  cwdLabel: string;
}

const QUICK_COMMANDS = [
  "ls -la",
  "pwd",
  "health",
  "aws sts get-caller-identity",
  "aws s3 ls",
  "aws ec2 describe-instances",
  "aws cloudtrail lookup-events",
  "info",
];

const AUTOCOMPLETE_COMMANDS = [
  "help",
  "clear",
  "ls -la",
  "pwd",
  "env",
  "whoami",
  "uname -a",
  "health",
  "info",
  "services",
  "curl -s $FLOCI_ENDPOINT/_floci/info | jq .",
  "aws sts get-caller-identity",
  "aws s3 ls",
  "aws ec2 describe-instances",
  "aws ec2 describe-vpcs",
  "aws dynamodb list-tables",
  "aws iam list-users",
  "aws iam list-roles",
  "aws sqs list-queues",
  "aws sns list-topics",
  "aws lambda list-functions",
  "aws ssm describe-parameters",
  "aws secretsmanager list-secrets",
  "aws kms list-keys",
  "aws rds describe-db-instances",
  "aws events list-event-buses",
  "aws stepfunctions list-state-machines",
  "aws cloudwatch describe-alarms",
  "aws logs describe-log-groups",
  "aws cognito-idp list-user-pools",
  "aws ecs list-clusters",
  "aws ecr describe-repositories",
  "aws route53 list-hosted-zones",
  "aws ses list-identities",
  "aws kinesis list-streams",
  "aws cloudfront list-distributions",
  "aws eks list-clusters",
  "aws elasticache describe-cache-clusters",
  "aws elbv2 describe-load-balancers",
  "aws acm list-certificates",
  "aws organizations list-accounts",
  "aws cloudtrail describe-trails",
  "aws cloudtrail lookup-events",
  "aws cloudformation list-stacks",
];

export function toggleCloudShell() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("toggle-floci-cloudshell"));
  }
}

export function CloudShell() {
  const { endpoint, currentEnvironment, health, isConnected } = useEndpoint();
  const { cloudMode } = useCloudTheme();

  const [isOpen, setIsOpen] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const [input, setInput] = useState("");
  const [running, setRunning] = useState(false);
  const [entriesByEnv, setEntriesByEnv] = useState<Record<string, ShellEntry[]>>({});
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [cwd, setCwd] = useState<string>("");
  const [homeDir, setHomeDir] = useState<string>("/home/cloudshell");
  const [shellMode, setShellMode] = useState<"docker" | "local" | null>(null);
  const [containerName, setContainerName] = useState<string | null>(null);

  const outputRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const envKey = `${currentEnvironment?.id || "default"}:${endpoint}`;
  const entries = entriesByEnv[envKey] || [];
  const setEntries = (updater: ShellEntry[] | ((prev: ShellEntry[]) => ShellEntry[])) => {
    setEntriesByEnv((prevMap) => {
      const current = prevMap[envKey] || [];
      const next = typeof updater === "function" ? updater(current) : updater;
      return { ...prevMap, [envKey]: next };
    });
  };

  const envHost = (currentEnvironment?.id || "floci")
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-");

  const formatCwd = (dir: string, home: string) => {
    if (!dir || dir === home) return "~";
    if (dir.startsWith(`${home}/`)) return `~${dir.slice(home.length)}`;
    return dir;
  };

  const cwdLabel = formatCwd(cwd, homeDir);

  useEffect(() => {
    setCwd("");
    setShellMode(null);
    setContainerName(null);
    setInput("");
    setHistoryIdx(-1);
  }, [envKey]);

  const shellTitle =
    cloudMode === "gcp"
      ? "Google Cloud Shell"
      : cloudMode === "azure"
        ? "Azure Cloud Shell"
        : cloudMode === "oci"
          ? "OCI Cloud Shell"
          : "AWS CloudShell";

  const promptPrefix =
    cloudMode === "gcp"
      ? "gcp-shell"
      : cloudMode === "azure"
        ? "az-shell"
        : cloudMode === "oci"
          ? "oci-shell"
          : "cloudshell";

  useEffect(() => {
    const handleToggle = () => setIsOpen((prev) => !prev);
    const handleKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "`") {
        e.preventDefault();
        setIsOpen((prev) => !prev);
      }
    };
    window.addEventListener("toggle-floci-cloudshell", handleToggle);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("toggle-floci-cloudshell", handleToggle);
      window.removeEventListener("keydown", handleKey);
    };
  }, []);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [isOpen]);

  useEffect(() => {
    if (outputRef.current) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }
  }, [entries, running]);

  const executeCommand = async (cmdText: string) => {
    const trimmed = cmdText.trim();
    if (!trimmed) return;

    if (trimmed === "clear" || trimmed === "cls") {
      setEntries([]);
      setInput("");
      return;
    }

    setHistory((prev) => [trimmed, ...prev.filter((c) => c !== trimmed)].slice(0, 50));
    setHistoryIdx(-1);
    setInput("");
    setRunning(true);
    const promptCwdAtRun = cwdLabel;

    try {
      const res = await fetch("/api/floci/cloudshell", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          command: trimmed,
          endpoint,
          envId: currentEnvironment?.id,
          envName: currentEnvironment?.name,
          provider: cloudMode,
          cwd: cwd || undefined,
        }),
      });
      const data = await res.json();
      if (data.cwd) setCwd(data.cwd);
      if (data.homeDir) setHomeDir(data.homeDir);
      if (data.mode) setShellMode(data.mode);
      if (data.containerName !== undefined) setContainerName(data.containerName);

      setEntries((prev) => [
        ...prev,
        {
          id: Date.now() + Math.random(),
          command: trimmed,
          output: data.output ?? "",
          exitCode: data.exitCode ?? (res.ok ? 0 : 1),
          durationMs: data.durationMs ?? 0,
          cwdLabel: promptCwdAtRun,
        },
      ]);
    } catch (e: any) {
      setEntries((prev) => [
        ...prev,
        {
          id: Date.now() + Math.random(),
          command: trimmed,
          output: `Request failed: ${e.message}`,
          exitCode: 1,
          durationMs: 0,
          cwdLabel: promptCwdAtRun,
        },
      ]);
    } finally {
      setRunning(false);
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  };

  const resetSandbox = async () => {
    if (running) return;
    setRunning(true);
    try {
      const res = await fetch("/api/floci/cloudshell", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reset: true,
          endpoint,
          envId: currentEnvironment?.id,
          envName: currentEnvironment?.name,
          provider: cloudMode,
        }),
      });
      const data = await res.json();
      if (data.cwd) setCwd(data.cwd);
      if (data.homeDir) setHomeDir(data.homeDir);
      if (data.mode) setShellMode(data.mode);
      if (data.containerName !== undefined) setContainerName(data.containerName);
      setEntries([
        {
          id: Date.now() + Math.random(),
          command: "reset-sandbox",
          output: data.output ?? "CloudShell sandbox reset.",
          exitCode: data.exitCode ?? 0,
          durationMs: data.durationMs ?? 0,
          cwdLabel: "~",
        },
      ]);
    } finally {
      setRunning(false);
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (history.length === 0) return;
      const next = Math.min(historyIdx + 1, history.length - 1);
      setHistoryIdx(next);
      setInput(history[next]);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (historyIdx <= 0) {
        setHistoryIdx(-1);
        setInput("");
      } else {
        const next = historyIdx - 1;
        setHistoryIdx(next);
        setInput(history[next]);
      }
    } else if (e.key === "Tab") {
      e.preventDefault();
      if (!input.trim()) return;
      const match = AUTOCOMPLETE_COMMANDS.find((c) =>
        c.toLowerCase().startsWith(input.toLowerCase())
      );
      if (match) setInput(match);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className={`fixed bottom-0 left-0 right-0 z-[9990] bg-[#0d1117] text-[#e6edf3] border-t border-[#30363d] shadow-2xl flex flex-col transition-all duration-150 ${
        isMaximized ? "h-[78vh]" : "h-[360px]"
      }`}
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between px-4 py-2 bg-[#161b22] border-b border-[#30363d] text-xs select-none">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-1.5 font-bold text-amber-400">
            <Terminal size={14} />
            <span>{shellTitle}</span>
          </div>
          <span className="px-2 py-0.5 rounded bg-[#21262d] border border-[#30363d] font-mono text-[11px] text-[#8b949e] truncate">
            {currentEnvironment?.name || "Floci"} · {endpoint}
          </span>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
              isConnected
                ? "bg-emerald-500/15 text-emerald-400"
                : "bg-rose-500/15 text-rose-400"
            }`}
          >
            {isConnected ? `Floci v${health?.version || "2.6.0"}` : "Disconnected"}
          </span>
          {shellMode && (
            <span
              className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-[10px] font-mono text-sky-300"
              title={
                shellMode === "docker"
                  ? `Isolated Docker container: ${containerName}`
                  : "Local bash workspace"
              }
            >
              <Box size={10} />
              {shellMode === "docker" ? containerName : "local-bash"}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={running}
            onClick={resetSandbox}
            className="p-1.5 rounded hover:bg-[#21262d] text-[#8b949e] hover:text-amber-300 cursor-pointer disabled:opacity-40"
            title="Reset CloudShell container / workspace for this environment"
          >
            <RotateCcw size={13} />
          </button>
          <button
            type="button"
            onClick={() => setEntries([])}
            className="p-1.5 rounded hover:bg-[#21262d] text-[#8b949e] hover:text-white cursor-pointer"
            title="Clear terminal"
          >
            <Trash2 size={13} />
          </button>
          <button
            type="button"
            onClick={() => setIsMaximized((m) => !m)}
            className="p-1.5 rounded hover:bg-[#21262d] text-[#8b949e] hover:text-white cursor-pointer"
            title={isMaximized ? "Restore height" : "Maximize"}
          >
            {isMaximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="p-1.5 rounded hover:bg-[#21262d] text-[#8b949e] hover:text-white cursor-pointer"
            title="Close CloudShell (Ctrl+`)"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Quick Commands Strip */}
      <div className="flex items-center gap-1.5 px-4 py-1.5 bg-[#12161d] border-b border-[#21262d] overflow-x-auto">
        <span className="text-[10px] uppercase tracking-wider text-[#8b949e] shrink-0 mr-1">
          Quick:
        </span>
        {QUICK_COMMANDS.map((cmd) => (
          <button
            key={cmd}
            type="button"
            disabled={running}
            onClick={() => executeCommand(cmd)}
            className="px-2 py-0.5 rounded bg-[#21262d] hover:bg-[#30363d] border border-[#30363d] text-[11px] font-mono text-[#c9d1d9] shrink-0 cursor-pointer transition-colors"
          >
            {cmd}
          </button>
        ))}
      </div>

      {/* Terminal Output */}
      <div
        ref={outputRef}
        onClick={() => inputRef.current?.focus()}
        className="flex-1 overflow-y-auto px-4 py-3 font-mono text-xs space-y-3"
      >
        {entries.length === 0 && (
          <div className="text-[#8b949e] space-y-1">
            <div>
              Welcome to <span className="text-amber-400 font-semibold">{shellTitle}</span> — real Linux shell pre-authenticated against{" "}
              <span className="text-emerald-400">{endpoint}</span>.
            </div>
            <div>
              Run any Linux or AWS CLI command (<span className="text-white">ls</span>, <span className="text-white">pwd</span>, <span className="text-white">aws s3 ls</span>, <span className="text-white">curl</span>, <span className="text-white">jq</span>, <span className="text-white">python3</span>), type <span className="text-white">help</span>, or press{" "}
              <span className="text-white">Ctrl+`</span> to toggle.
            </div>
          </div>
        )}

        {entries.map((entry) => (
          <div key={entry.id} className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-emerald-400 font-semibold">
                  {promptPrefix}@{envHost}:{entry.cwdLabel}$
                </span>
                <span className="text-white">{entry.command}</span>
              </div>
              <div className="flex items-center gap-2 text-[10px] text-[#8b949e]">
                <span>{entry.durationMs}ms</span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(entry.output);
                    setCopiedId(entry.id);
                    setTimeout(() => setCopiedId(null), 1500);
                  }}
                  className="hover:text-white cursor-pointer"
                  title="Copy output"
                >
                  {copiedId === entry.id ? (
                    <Check size={11} className="text-emerald-400" />
                  ) : (
                    <Copy size={11} />
                  )}
                </button>
              </div>
            </div>
            <pre
              className={`whitespace-pre-wrap break-words pl-3 border-l-2 leading-relaxed ${
                entry.exitCode === 0
                  ? "border-[#30363d] text-[#c9d1d9]"
                  : "border-rose-500/60 text-rose-300"
              }`}
            >
              {entry.output}
            </pre>
          </div>
        ))}

        {running && (
          <div className="flex items-center gap-2 text-amber-400">
            <Loader2 size={13} className="animate-spin" />
            <span>Executing against {endpoint}...</span>
          </div>
        )}
      </div>

      {/* Command Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          executeCommand(input);
        }}
        className="flex items-center gap-2 px-4 py-2.5 bg-[#161b22] border-t border-[#30363d]"
      >
        <span className="font-mono text-xs text-emerald-400 font-semibold shrink-0">
          {promptPrefix}@{envHost}:{cwdLabel}$
        </span>
        <input
          ref={inputRef}
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={running}
          placeholder="ls -la  |  aws s3 ls  |  aws ec2 describe-instances  |  health  |  help"
          className="flex-1 bg-transparent text-xs font-mono text-white placeholder-[#6e7681] focus:outline-none"
        />
        <button
          type="submit"
          disabled={running || !input.trim()}
          className="px-2.5 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 text-[11px] font-semibold flex items-center gap-1 disabled:opacity-40 cursor-pointer"
        >
          <Play size={11} /> Run
        </button>
      </form>
    </div>
  );
}
