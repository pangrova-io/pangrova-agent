import { isWriteSql } from './utils';
import type { AgentPolicy, AuditDecision, Connection } from '../types';

export interface AgentPolicyRequest {
  tool: 'schema' | 'query' | 'explain' | 'profile';
  target: string;
  sql?: string;
  rowEstimate?: number;
  byteEstimate?: number;
}

export interface AgentPolicyDecision {
  decision: AuditDecision;
  reason: string;
  effectiveRows?: number;
  redactedFields: string[];
}

function targetParts(target: string, sql = ''): { catalog?: string; schema?: string } {
  const source = `${target} ${sql}`.toLowerCase();
  const catalog = source.match(/\b(iceberg|system)\s*\.\s*([a-z_][a-z0-9_]*)/i);
  if (!catalog) return {};
  return { catalog: catalog[1].toLowerCase(), schema: catalog[2].toLowerCase() };
}

export function evaluateAgentPolicy(
  policy: AgentPolicy,
  connection: Connection | undefined,
  request: AgentPolicyRequest,
): AgentPolicyDecision {
  const redactedFields = policy.redactedFields.filter((field) => `${request.target} ${request.sql ?? ''}`.toLowerCase().includes(field.toLowerCase()));
  if (!policy.enabled) return { decision: 'blocked', reason: 'MCP is disabled. Enable it explicitly after reviewing the data-egress warning.', redactedFields };
  if (!connection) return { decision: 'blocked', reason: 'The selected connection no longer exists.', redactedFields };
  if (connection.status !== 'connected') return { decision: 'blocked', reason: 'The selected connection is offline.', redactedFields };
  if (policy.mode === 'blocked') return { decision: 'blocked', reason: 'Access mode is Blocked; no MCP tool can read data.', redactedFields };
  if (policy.requireReadOnlyRole && !connection.readOnlyRole) return { decision: 'blocked', reason: 'A verified server-side read-only role is required.', redactedFields };
  if (request.tool === 'query' && policy.mode === 'show') return { decision: 'blocked', reason: 'Show in App never returns rows. Switch to Read for query results.', redactedFields };
  if ((request.tool === 'query' || request.tool === 'explain') && isWriteSql(request.sql ?? '')) {
    return { decision: 'blocked', reason: 'Write SQL is not exposed. Server-side RBAC remains the final authorization boundary.', redactedFields };
  }
  const parts = targetParts(request.target, request.sql);
  if (parts.catalog && policy.allowedCatalogs.length > 0 && !policy.allowedCatalogs.includes(parts.catalog)) {
    return { decision: 'blocked', reason: `Catalog ${parts.catalog} is outside the allowlist.`, redactedFields };
  }
  if (parts.schema && policy.allowedSchemas.length > 0 && !policy.allowedSchemas.includes(parts.schema)) {
    return { decision: 'blocked', reason: `Schema ${parts.schema} is outside the allowlist.`, redactedFields };
  }
  if ((request.rowEstimate ?? 0) > policy.maxRows || (request.byteEstimate ?? 0) > policy.maxBytes * 1024 * 1024) {
    return {
      decision: 'allowed',
      reason: `Allowed with caps: at most ${policy.maxRows} rows and ${policy.maxBytes} MB.`,
      effectiveRows: Math.min(request.rowEstimate ?? policy.maxRows, policy.maxRows),
      redactedFields,
    };
  }
  if (redactedFields.length > 0) {
    return { decision: 'redacted', reason: `Allowed; ${redactedFields.join(', ')} will be removed or masked before data leaves the app.`, redactedFields };
  }
  return { decision: 'allowed', reason: 'Allowed by the current connection, mode, allowlist, and caps.', redactedFields };
}
