import { Inject, Injectable } from '@nestjs/common';

import {
	DownstreamRequest,
	DownstreamResponse,
	DownstreamService,
	DownstreamUnavailableError,
} from '../../common/http/downstream.service';

export const CLASSES_DOWNSTREAM = Symbol('CLASSES_DOWNSTREAM');

const CLASSES_PREFIX = '/api/v1/classes';
const PROBLEM_CONTENT_TYPE = 'application/problem+json';

/** Envelope de indisponibilidade do AD-10: 503 + problem+json estável, com code de infraestrutura. */
export const CLASSES_UNAVAILABLE_BODY = JSON.stringify({
	type: 'about:blank',
	title: 'Dependência indisponível',
	status: 503,
	code: 'BFF-DOWNSTREAM-UNAVAILABLE',
	detail: 'O contexto classes não respondeu. Tente novamente em instantes.',
});

export type ForwardClassesRequest = Omit<DownstreamRequest, 'path'> & { suffix: string };

/**
 * Proxy do contexto `classes` (AD-6: *proxy*, não read-model de composição).
 *
 * Repassa a chamada ao contexto e devolve a resposta **como veio**: mesmo status, mesmo corpo.
 * Recusas do domínio (`400`, `401`, `403`, `404`, `409`, `422` em `application/problem+json`)
 * sobem intactas — o BFF não reinterpreta regra de negócio. Só a indisponibilidade vira 503.
 */
@Injectable()
export class ClassesService {
	constructor(@Inject(CLASSES_DOWNSTREAM) private readonly downstream: DownstreamService) {}

	async forward(request: ForwardClassesRequest): Promise<DownstreamResponse> {
		try {
			const response = await this.downstream.send({
				method: request.method,
				path: `${CLASSES_PREFIX}${request.suffix}`,
				body: request.body,
				contentType: request.contentType,
				bearerToken: request.bearerToken,
			});
			return applyStudentRosterLgpdMask(request, response);
		}
		catch (error) {
			if (error instanceof DownstreamUnavailableError) {
				return {
					status: 503,
					body: CLASSES_UNAVAILABLE_BODY,
					contentType: PROBLEM_CONTENT_TYPE,
				};
			}
			throw error;
		}
	}
}

const ROSTER_READER_ROLES = new Set([
	'coordenador',
	'coordinator',
	'administrator',
	'admin',
	'professor',
]);

const STUDENT_ROLES = new Set(['student', 'aluno']);

interface DecodedJwtClaims {
	sub?: string;
	studentId?: string;
	roles?: string[];
	realm_access?: { roles?: string[] };
}

function decodeJwtPayload(token: string | undefined): DecodedJwtClaims | null {
	if (!token) {
		return null;
	}
	const parts = token.split('.');
	if (parts.length < 2) {
		return null;
	}
	try {
		const raw = Buffer.from(parts[1], 'base64url').toString('utf8');
		const parsed = JSON.parse(raw);
		return parsed && typeof parsed === 'object' ? (parsed as DecodedJwtClaims) : null;
	}
	catch {
		return null;
	}
}

function isStudentOnlyClaims(claims: DecodedJwtClaims | null): boolean {
	if (!claims) {
		return false;
	}
	const roles = [
		...(Array.isArray(claims.realm_access?.roles) ? claims.realm_access.roles : []),
		...(Array.isArray(claims.roles) ? claims.roles : []),
	].map((r) => String(r).trim().toLowerCase());

	const hasStudent = roles.some((r) => STUDENT_ROLES.has(r));
	const canReadRoster = roles.some((r) => ROSTER_READER_ROLES.has(r));
	return hasStudent && !canReadRoster;
}

function maskClassRoster(entry: unknown, selfStudentId: string | undefined): unknown {
	if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
		return entry;
	}
	const record = entry as Record<string, unknown>;
	if (!Array.isArray(record.studentIds)) {
		return entry;
	}
	const filtered = selfStudentId
		? record.studentIds.filter((id) => id === selfStudentId)
		: [];
	return { ...record, studentIds: filtered };
}

/**
 * NFR-LGPD-2: quando o chamador é exclusivamente `student`, o BFF filtra `studentIds`
 * na leitura de turmas para não expor o roster (colegas matriculados).
 */
function applyStudentRosterLgpdMask(
	request: ForwardClassesRequest,
	response: DownstreamResponse,
): DownstreamResponse {
	if (request.method.toUpperCase() !== 'GET' || response.status !== 200 || !response.body) {
		return response;
	}
	const pathWithoutQuery = request.suffix.split('?')[0];
	if (pathWithoutQuery.includes('/reviews')) {
		return response;
	}
	const claims = decodeJwtPayload(request.bearerToken);
	if (!isStudentOnlyClaims(claims)) {
		return response;
	}
	const selfStudentId =
		typeof claims?.studentId === 'string' && claims.studentId.trim()
			? claims.studentId.trim()
			: typeof claims?.sub === 'string' && claims.sub.trim()
				? claims.sub.trim()
				: undefined;

	try {
		const parsed = JSON.parse(response.body);
		const masked = Array.isArray(parsed)
			? parsed.map((item) => maskClassRoster(item, selfStudentId))
			: maskClassRoster(parsed, selfStudentId);
		return { ...response, body: JSON.stringify(masked) };
	}
	catch {
		return response;
	}
}
