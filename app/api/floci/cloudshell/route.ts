import { NextRequest, NextResponse } from "next/server";
import { GetCallerIdentityCommand } from "@aws-sdk/client-sts";
import {
  ListBucketsCommand,
  ListObjectsV2Command,
  CreateBucketCommand,
  DeleteBucketCommand,
} from "@aws-sdk/client-s3";
import {
  DescribeInstancesCommand,
  DescribeVpcsCommand,
  DescribeSecurityGroupsCommand,
} from "@aws-sdk/client-ec2";
import { ListTablesCommand } from "@aws-sdk/client-dynamodb";
import {
  ListUsersCommand,
  ListRolesCommand,
  ListPoliciesCommand,
} from "@aws-sdk/client-iam";
import { ListQueuesCommand } from "@aws-sdk/client-sqs";
import { ListTopicsCommand } from "@aws-sdk/client-sns";
import { ListFunctionsCommand } from "@aws-sdk/client-lambda";
import { DescribeParametersCommand } from "@aws-sdk/client-ssm";
import { ListSecretsCommand } from "@aws-sdk/client-secrets-manager";
import { ListKeysCommand } from "@aws-sdk/client-kms";
import { DescribeDBInstancesCommand } from "@aws-sdk/client-rds";
import { GetRestApisCommand } from "@aws-sdk/client-api-gateway";
import { GetApisCommand } from "@aws-sdk/client-apigatewayv2";
import { ListEventBusesCommand, ListRulesCommand } from "@aws-sdk/client-eventbridge";
import { ListStateMachinesCommand } from "@aws-sdk/client-sfn";
import { DescribeAlarmsCommand, ListMetricsCommand } from "@aws-sdk/client-cloudwatch";
import { DescribeLogGroupsCommand } from "@aws-sdk/client-cloudwatch-logs";
import { ListUserPoolsCommand } from "@aws-sdk/client-cognito-identity-provider";
import { ListClustersCommand as ListECSClustersCommand } from "@aws-sdk/client-ecs";
import { DescribeRepositoriesCommand } from "@aws-sdk/client-ecr";
import { ListHostedZonesCommand } from "@aws-sdk/client-route-53";
import { ListIdentitiesCommand } from "@aws-sdk/client-ses";
import { ListStreamsCommand } from "@aws-sdk/client-kinesis";
import { ListDistributionsCommand } from "@aws-sdk/client-cloudfront";
import { ListClustersCommand as ListEKSClustersCommand } from "@aws-sdk/client-eks";
import { DescribeCacheClustersCommand } from "@aws-sdk/client-elasticache";
import {
  DescribeLoadBalancersCommand,
  DescribeTargetGroupsCommand,
} from "@aws-sdk/client-elastic-load-balancing-v2";
import { ListCertificatesCommand } from "@aws-sdk/client-acm";
import {
  DescribeOrganizationCommand,
  ListAccountsCommand,
} from "@aws-sdk/client-organizations";
import {
  DescribeTrailsCommand,
  LookupEventsCommand,
} from "@aws-sdk/client-cloudtrail";
import { ListStacksCommand } from "@aws-sdk/client-cloudformation";
import {
  resolveEndpoint,
  DEFAULT_AWS_REGION,
  fetchFlociHealth,
  getSTSClient,
  getS3Client,
  getEC2Client,
  getDynamoDBClient,
  getIAMClient,
  getSQSClient,
  getSNSClient,
  getLambdaClient,
  getSSMClient,
  getSecretsManagerClient,
  getKMSClient,
  getRDSClient,
  getAPIGatewayClient,
  getAPIGatewayV2Client,
  getEventBridgeClient,
  getStepFunctionsClient,
  getCloudWatchClient,
  getCloudWatchLogsClient,
  getCognitoClient,
  getECSClient,
  getECRClient,
  getRoute53Client,
  getSESClient,
  getKinesisClient,
  getCloudFrontClient,
  getEKSClient,
  getElastiCacheClient,
  getELBv2Client,
  getACMClient,
  getOrganizationsClient,
  getCloudTrailClient,
  getCloudFormationClient,
} from "@/lib/floci-client";

export const dynamic = "force-dynamic";

function tokenize(cmd: string): string[] {
  const tokens: string[] = [];
  let cur = "";
  let quote: string | null = null;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) {
        tokens.push(cur);
        cur = "";
      }
    } else {
      cur += ch;
    }
  }
  if (cur) tokens.push(cur);
  return tokens;
}

const HELP_TEXT = `Floci CloudShell — Interactive Cloud CLI & Emulator Probe

Built-in commands:
  help                          Show this help message
  clear                         Clear terminal output
  env                           Show active endpoint, region & credentials
  health | info                 Query /_floci/info and /_floci/health
  services                      List active services on connected Floci instance
  curl [METHOD] <path> [body]   Send raw HTTP request to active Floci endpoint
                                Example: curl /_floci/info

AWS CLI commands (auto-targeted at active Floci endpoint):
  aws sts get-caller-identity
  aws s3 ls [s3://bucket] | mb s3://<bucket> | rb s3://<bucket>
  aws ec2 describe-instances | describe-vpcs | describe-security-groups
  aws dynamodb list-tables
  aws iam list-users | list-roles | list-policies
  aws sqs list-queues
  aws sns list-topics
  aws lambda list-functions
  aws ssm describe-parameters
  aws secretsmanager list-secrets
  aws kms list-keys
  aws rds describe-db-instances
  aws apigateway get-rest-apis  |  aws apigatewayv2 get-apis
  aws events list-event-buses | list-rules
  aws stepfunctions list-state-machines
  aws cloudwatch describe-alarms | list-metrics
  aws logs describe-log-groups
  aws cognito-idp list-user-pools
  aws ecs list-clusters         |  aws ecr describe-repositories
  aws route53 list-hosted-zones |  aws ses list-identities
  aws kinesis list-streams      |  aws cloudfront list-distributions
  aws eks list-clusters         |  aws elasticache describe-cache-clusters
  aws elbv2 describe-load-balancers | describe-target-groups
  aws acm list-certificates     |  aws organizations list-accounts
  aws cloudtrail describe-trails | lookup-events
  aws cloudformation list-stacks`;

export async function POST(req: NextRequest) {
  const startedAt = Date.now();
  try {
    const body = await req.json();
    const rawCommand = String(body.command || "").trim();
    const endpoint = resolveEndpoint(body.endpoint);

    if (!rawCommand) {
      return NextResponse.json({ output: "", exitCode: 0, durationMs: 0 });
    }

    const args = tokenize(rawCommand);
    const bin = args[0].toLowerCase();

    if (bin === "help" || bin === "?") {
      return NextResponse.json({
        output: HELP_TEXT,
        exitCode: 0,
        durationMs: Date.now() - startedAt,
      });
    }

    if (bin === "env") {
      const output = [
        `AWS_ENDPOINT_URL=${endpoint}`,
        `FLOCI_ENDPOINT=${endpoint}`,
        `AWS_DEFAULT_REGION=${DEFAULT_AWS_REGION}`,
        `AWS_ACCESS_KEY_ID=mock`,
        `CONSOLE_VERSION=1.8.0`,
      ].join("\n");
      return NextResponse.json({
        output,
        exitCode: 0,
        durationMs: Date.now() - startedAt,
      });
    }

    if (bin === "health" || bin === "info") {
      const health = await fetchFlociHealth(endpoint);
      return NextResponse.json({
        output: JSON.stringify(health, null, 2),
        exitCode: 0,
        durationMs: Date.now() - startedAt,
      });
    }

    if (bin === "services") {
      const health = await fetchFlociHealth(endpoint);
      const entries = Object.entries(health.services || {}).sort(([a], [b]) =>
        a.localeCompare(b)
      );
      const output = entries.length
        ? entries.map(([k, v]) => `${k.padEnd(28)} ${v}`).join("\n")
        : "No services reported.";
      return NextResponse.json({
        output: `Services (${entries.length}):\n${output}`,
        exitCode: 0,
        durationMs: Date.now() - startedAt,
      });
    }

    if (bin === "curl") {
      let method = "GET";
      let pathArg = args[1] || "/_floci/info";
      let bodyArg: string | undefined;

      if (["GET", "POST", "PUT", "DELETE", "PATCH"].includes(pathArg.toUpperCase())) {
        method = pathArg.toUpperCase();
        pathArg = args[2] || "/_floci/info";
        bodyArg = args.slice(3).join(" ") || undefined;
      } else {
        bodyArg = args.slice(2).join(" ") || undefined;
      }

      const cleanPath = pathArg.startsWith("/") ? pathArg : `/${pathArg}`;
      const res = await fetch(`${endpoint}${cleanPath}`, {
        method,
        headers: bodyArg ? { "Content-Type": "application/json" } : undefined,
        body: method !== "GET" && bodyArg ? bodyArg : undefined,
        cache: "no-store",
      });
      const text = await res.text();
      let formatted = text;
      try {
        formatted = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        // plain text response
      }
      return NextResponse.json({
        output: `HTTP ${res.status} ${res.statusText}\n${formatted}`,
        exitCode: res.ok ? 0 : 1,
        durationMs: Date.now() - startedAt,
      });
    }

    if (bin === "aws" || bin === "floci") {
      // Strip optional --endpoint-url=... flags if user pasted a full aws cli command
      const cleanArgs = args.slice(1).filter((a) => !a.startsWith("--endpoint-url"));
      const service = (cleanArgs[0] || "").toLowerCase();
      const op = (cleanArgs[1] || "").toLowerCase();
      const rest = cleanArgs.slice(2);

      let result: any;

      switch (service) {
        case "sts":
          if (op === "get-caller-identity") {
            result = await getSTSClient(endpoint).send(new GetCallerIdentityCommand({}));
          }
          break;

        case "s3":
          if (op === "ls") {
            const target = rest[0];
            if (target && target.startsWith("s3://")) {
              const bucket = target.replace(/^s3:\/\//, "").split("/")[0];
              const res = await getS3Client(endpoint).send(
                new ListObjectsV2Command({ Bucket: bucket })
              );
              const lines = (res.Contents || []).map(
                (o) =>
                  `${(o.LastModified ? new Date(o.LastModified).toISOString() : "").padEnd(25)} ${String(o.Size ?? 0).padStart(10)}  ${o.Key}`
              );
              return NextResponse.json({
                output: lines.join("\n") || `(empty bucket: ${bucket})`,
                exitCode: 0,
                durationMs: Date.now() - startedAt,
              });
            }
            const res = await getS3Client(endpoint).send(new ListBucketsCommand({}));
            const lines = (res.Buckets || []).map(
              (b) =>
                `${(b.CreationDate ? new Date(b.CreationDate).toISOString() : "").padEnd(25)} s3://${b.Name}`
            );
            return NextResponse.json({
              output: lines.join("\n") || "(no buckets)",
              exitCode: 0,
              durationMs: Date.now() - startedAt,
            });
          }
          if (op === "mb" && rest[0]) {
            const bucket = rest[0].replace(/^s3:\/\//, "");
            await getS3Client(endpoint).send(new CreateBucketCommand({ Bucket: bucket }));
            return NextResponse.json({
              output: `make_bucket: s3://${bucket}`,
              exitCode: 0,
              durationMs: Date.now() - startedAt,
            });
          }
          if (op === "rb" && rest[0]) {
            const bucket = rest[0].replace(/^s3:\/\//, "");
            await getS3Client(endpoint).send(new DeleteBucketCommand({ Bucket: bucket }));
            return NextResponse.json({
              output: `remove_bucket: s3://${bucket}`,
              exitCode: 0,
              durationMs: Date.now() - startedAt,
            });
          }
          break;

        case "ec2":
          if (op === "describe-instances") {
            result = await getEC2Client(endpoint).send(new DescribeInstancesCommand({}));
          } else if (op === "describe-vpcs") {
            result = await getEC2Client(endpoint).send(new DescribeVpcsCommand({}));
          } else if (op === "describe-security-groups") {
            result = await getEC2Client(endpoint).send(new DescribeSecurityGroupsCommand({}));
          }
          break;

        case "dynamodb":
          if (op === "list-tables") {
            result = await getDynamoDBClient(endpoint).send(new ListTablesCommand({}));
          }
          break;

        case "iam":
          if (op === "list-users") result = await getIAMClient(endpoint).send(new ListUsersCommand({}));
          else if (op === "list-roles") result = await getIAMClient(endpoint).send(new ListRolesCommand({}));
          else if (op === "list-policies") result = await getIAMClient(endpoint).send(new ListPoliciesCommand({ Scope: "Local" }));
          break;

        case "sqs":
          if (op === "list-queues") result = await getSQSClient(endpoint).send(new ListQueuesCommand({}));
          break;

        case "sns":
          if (op === "list-topics") result = await getSNSClient(endpoint).send(new ListTopicsCommand({}));
          break;

        case "lambda":
          if (op === "list-functions") result = await getLambdaClient(endpoint).send(new ListFunctionsCommand({}));
          break;

        case "ssm":
          if (op === "describe-parameters") result = await getSSMClient(endpoint).send(new DescribeParametersCommand({}));
          break;

        case "secretsmanager":
          if (op === "list-secrets") result = await getSecretsManagerClient(endpoint).send(new ListSecretsCommand({}));
          break;

        case "kms":
          if (op === "list-keys") result = await getKMSClient(endpoint).send(new ListKeysCommand({}));
          break;

        case "rds":
          if (op === "describe-db-instances") result = await getRDSClient(endpoint).send(new DescribeDBInstancesCommand({}));
          break;

        case "apigateway":
          if (op === "get-rest-apis") result = await getAPIGatewayClient(endpoint).send(new GetRestApisCommand({}));
          break;

        case "apigatewayv2":
          if (op === "get-apis") result = await getAPIGatewayV2Client(endpoint).send(new GetApisCommand({}));
          break;

        case "events":
        case "eventbridge":
          if (op === "list-event-buses") result = await getEventBridgeClient(endpoint).send(new ListEventBusesCommand({}));
          else if (op === "list-rules") result = await getEventBridgeClient(endpoint).send(new ListRulesCommand({}));
          break;

        case "stepfunctions":
        case "sfn":
          if (op === "list-state-machines") result = await getStepFunctionsClient(endpoint).send(new ListStateMachinesCommand({}));
          break;

        case "cloudwatch":
          if (op === "describe-alarms") result = await getCloudWatchClient(endpoint).send(new DescribeAlarmsCommand({}));
          else if (op === "list-metrics") result = await getCloudWatchClient(endpoint).send(new ListMetricsCommand({}));
          break;

        case "logs":
          if (op === "describe-log-groups") result = await getCloudWatchLogsClient(endpoint).send(new DescribeLogGroupsCommand({}));
          break;

        case "cognito-idp":
        case "cognito":
          if (op === "list-user-pools") result = await getCognitoClient(endpoint).send(new ListUserPoolsCommand({ MaxResults: 60 }));
          break;

        case "ecs":
          if (op === "list-clusters") result = await getECSClient(endpoint).send(new ListECSClustersCommand({}));
          break;

        case "ecr":
          if (op === "describe-repositories") result = await getECRClient(endpoint).send(new DescribeRepositoriesCommand({}));
          break;

        case "route53":
          if (op === "list-hosted-zones") result = await getRoute53Client(endpoint).send(new ListHostedZonesCommand({}));
          break;

        case "ses":
          if (op === "list-identities") result = await getSESClient(endpoint).send(new ListIdentitiesCommand({}));
          break;

        case "kinesis":
          if (op === "list-streams") result = await getKinesisClient(endpoint).send(new ListStreamsCommand({}));
          break;

        case "cloudfront":
          if (op === "list-distributions") result = await getCloudFrontClient(endpoint).send(new ListDistributionsCommand({}));
          break;

        case "eks":
          if (op === "list-clusters") result = await getEKSClient(endpoint).send(new ListEKSClustersCommand({}));
          break;

        case "elasticache":
          if (op === "describe-cache-clusters") result = await getElastiCacheClient(endpoint).send(new DescribeCacheClustersCommand({}));
          break;

        case "elbv2":
          if (op === "describe-load-balancers") result = await getELBv2Client(endpoint).send(new DescribeLoadBalancersCommand({}));
          else if (op === "describe-target-groups") result = await getELBv2Client(endpoint).send(new DescribeTargetGroupsCommand({}));
          break;

        case "acm":
          if (op === "list-certificates") result = await getACMClient(endpoint).send(new ListCertificatesCommand({}));
          break;

        case "organizations":
          if (op === "describe-organization") result = await getOrganizationsClient(endpoint).send(new DescribeOrganizationCommand({}));
          else if (op === "list-accounts") result = await getOrganizationsClient(endpoint).send(new ListAccountsCommand({}));
          break;

        case "cloudtrail":
          if (op === "describe-trails") result = await getCloudTrailClient(endpoint).send(new DescribeTrailsCommand({}));
          else if (op === "lookup-events") result = await getCloudTrailClient(endpoint).send(new LookupEventsCommand({ MaxResults: 25 }));
          break;

        case "cloudformation":
          if (op === "list-stacks") result = await getCloudFormationClient(endpoint).send(new ListStacksCommand({}));
          break;
      }

      if (result !== undefined) {
        const { $metadata, ...clean } = result;
        return NextResponse.json({
          output: JSON.stringify(clean, null, 2),
          exitCode: 0,
          durationMs: Date.now() - startedAt,
        });
      }

      return NextResponse.json({
        output: `Unsupported command: "${rawCommand}"\nType "help" to see supported AWS CLI & CloudShell commands.`,
        exitCode: 1,
        durationMs: Date.now() - startedAt,
      });
    }

    return NextResponse.json({
      output: `Unknown command: "${bin}". Type "help" for available commands.`,
      exitCode: 127,
      durationMs: Date.now() - startedAt,
    });
  } catch (error: any) {
    return NextResponse.json({
      output: `Error: ${error?.message || "Command execution failed"}`,
      exitCode: 1,
      durationMs: Date.now() - startedAt,
    });
  }
}
