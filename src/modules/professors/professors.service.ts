import { Inject, Injectable } from '@nestjs/common';
import { currentSemester } from '../../common/academic/current-semester';
import {
	DownstreamResponse,
	DownstreamService,
	DownstreamUnavailableError,
} from '../../common/http/downstream.service';
import { validClass, validEmployee, validProfessor } from './composition-contract';

export const PROFESSORS_DOWNSTREAM = 'PROFESSORS_DOWNSTREAM';
export const PROFESSORS_CLASSES_DOWNSTREAM = 'PROFESSORS_CLASSES_DOWNSTREAM';
export const PROFESSORS_EMPLOYEES_DOWNSTREAM = 'PROFESSORS_EMPLOYEES_DOWNSTREAM';
export const PROFESSORS_CLOCK = 'PROFESSORS_CLOCK';

export type ProfessorsCompose = 'collection' | 'item';

export interface ProfessorsForwardRequest {
	method: string;
	suffix: string;
	query: string;
	body?: Buffer | string;
	contentType?: string;
	bearerToken?: string;
	signal?: AbortSignal;
	professorId?: string;
}

export interface ProfessorsForwardResponse {
	status: number;
	body: string;
	contentType?: string;
	headers: Record<string, string>;
}

type JsonResource = Record<string, unknown>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isObject = (value: unknown): value is JsonResource =>
	value !== null && typeof value === 'object' && !Array.isArray(value);

function problem(
	status: number,
	title: string,
	detail: string,
	code: string,
): ProfessorsForwardResponse {
	return {
		status,
		contentType: 'application/problem+json',
		headers: { 'cache-control': 'no-store' },
		body: JSON.stringify({
			type: 'urn:closed-cras:bff:dependency',
			title,
			status,
			detail,
			code,
		}),
	};
}

function compositionUnavailable(
	detail = 'Não foi possível obter as turmas ou o funcionário do professor.',
): ProfessorsForwardResponse {
	return problem(503, 'Serviço de composição indisponível', detail, 'BFF-DEPENDENCY');
}

function downstreamUnavailable(): ProfessorsForwardResponse {
	return problem(
		503,
		'Dependência indisponível',
		'O contexto professors não respondeu. Tente novamente em instantes.',
		'BFF-DEPENDENCY',
	);
}

function inactiveEmployee(): ProfessorsForwardResponse {
	return {
		status: 409,
		contentType: 'application/problem+json',
		headers: { 'cache-control': 'no-store' },
		body: JSON.stringify({
			type: 'about:blank',
			title: 'Funcionário inativo',
			status: 409,
			detail: 'O funcionário informado está inativo.',
			code: 'BFF-EMPLOYEE-INACTIVE',
		}),
	};
}

function asForward(response: DownstreamResponse): ProfessorsForwardResponse {
	return {
		status: response.status,
		body: response.body,
		contentType: response.contentType ?? undefined,
		headers: { ...(response.headers ?? {}) },
	};
}

@Injectable()
export class ProfessorsService {
	constructor(
		@Inject(PROFESSORS_DOWNSTREAM) private readonly professors: DownstreamService,
		@Inject(PROFESSORS_CLASSES_DOWNSTREAM) private readonly classes: DownstreamService,
		@Inject(PROFESSORS_EMPLOYEES_DOWNSTREAM) private readonly employees: DownstreamService,
		@Inject(PROFESSORS_CLOCK) private readonly clock: () => Date,
	) {}

	async forward(
		request: ProfessorsForwardRequest,
		compose?: ProfessorsCompose,
	): Promise<ProfessorsForwardResponse> {
		if (request.method.toUpperCase() === 'POST' && request.suffix === '') {
			const refused = await this.guardCreate(request);
			if (refused) return refused;
		}

		const requestBody =
			typeof request.body === 'string'
				? request.body
				: Buffer.isBuffer(request.body)
					? request.body.toString('utf8')
					: undefined;

		try {
			const response = await this.professors.send({
				method: request.method,
				path: `/api/v1/professors${request.suffix}${request.query}`,
				body: requestBody,
				contentType: request.contentType,
				bearerToken: request.bearerToken,
				signal: request.signal,
			});

			if (!compose || response.status !== 200) {
				return asForward(response);
			}

			try {
				return await this.compose(response, request, compose);
			} catch {
				return compositionUnavailable();
			}
		} catch (error) {
			if (error instanceof DownstreamUnavailableError) {
				return compose ? compositionUnavailable() : downstreamUnavailable();
			}
			throw error;
		}
	}

	/**
	 * O serviço professors grava qualquer employeeId (AD-2). A recusa de funcionário
	 * inexistente ou inativo fica aqui, antes do POST, para a tela manter o formulário.
	 * Corpo sem employeeId segue para o domínio, que responde 400.
	 */
	private async guardCreate(
		request: ProfessorsForwardRequest,
	): Promise<ProfessorsForwardResponse | undefined> {
		const employeeId = employeeIdOf(request.body);
		if (!employeeId) return undefined;

		let result: DownstreamResponse;
		try {
			result = await this.employees.send({
				method: 'GET',
				path: `/api/v1/employees/${employeeId}`,
				bearerToken: request.bearerToken,
				signal: request.signal,
			});
		} catch (error) {
			if (error instanceof DownstreamUnavailableError) {
				return compositionUnavailable('Não foi possível consultar o funcionário.');
			}
			throw error;
		}

		if (result.status === 404) return asForward(result);
		if (result.status !== 200) {
			return result.status >= 500
				? compositionUnavailable('Não foi possível consultar o funcionário.')
				: asForward(result);
		}

		let employee: unknown;
		try {
			employee = JSON.parse(result.body);
		} catch {
			return compositionUnavailable('Não foi possível consultar o funcionário.');
		}
		if (!isObject(employee) || !validEmployee(employee) || employee.enabled === false) {
			return compositionUnavailable('Não foi possível consultar o funcionário.');
		}
		if (employee.status !== 'Active') return inactiveEmployee();
		return undefined;
	}

	private async compose(
		response: DownstreamResponse,
		request: ProfessorsForwardRequest,
		mode: ProfessorsCompose,
	): Promise<ProfessorsForwardResponse> {
		const payload: unknown = JSON.parse(response.body);
		if (mode === 'item' && !isObject(payload)) {
			throw new Error('Invalid professor item');
		}
		if (mode === 'collection' && !Array.isArray(payload)) {
			throw new Error('Invalid professor collection');
		}

		const professors: JsonResource[] =
			mode === 'collection' ? (payload as JsonResource[]) : [payload as JsonResource];

		if (!professors.every((professor) => isObject(professor) && validProfessor(professor))) {
			throw new Error('Invalid professor payload');
		}

		const headers: Record<string, string> = { ...response.headers, 'cache-control': 'no-store' };
		delete headers.etag;
		delete headers['last-modified'];

		if (mode === 'collection' && professors.length === 0) {
			return {
				status: 200,
				contentType: 'application/json',
				headers,
				body: JSON.stringify([]),
			};
		}

		const { year, semester } = currentSemester(this.clock());
		const query = new URLSearchParams({ year: String(year), semester: String(semester) });
		if (mode === 'item') {
			query.set('professorId', request.professorId ?? String(professors[0]._id));
		}

		const employeePath =
			mode === 'item'
				? `/api/v1/employees/${String(professors[0].employeeId)}`
				: '/api/v1/employees';

		const [classesResult, employeesResult] = await Promise.all([
			this.classes.send({
				method: 'GET',
				path: `/api/v1/classes?${query.toString()}`,
				bearerToken: request.bearerToken,
				signal: request.signal,
			}),
			this.employees.send({
				method: 'GET',
				path: employeePath,
				bearerToken: request.bearerToken,
				signal: request.signal,
			}),
		]);

		if (classesResult.status !== 200 || employeesResult.status !== 200) {
			throw new DownstreamUnavailableError('professors-composition', 'downstream status');
		}

		const classesPayload: unknown = JSON.parse(classesResult.body);
		if (!Array.isArray(classesPayload)) throw new Error('Invalid classes payload');

		const grouped = new Map<string, JsonResource[]>();
		for (const item of classesPayload) {
			if (!isObject(item) || !validClass(item)) throw new Error('Invalid class');
			if (!item.enabled || item.year !== year || item.semester !== semester || !item.professorId) {
				continue;
			}
			const professorId = String(item.professorId);
			const linked = grouped.get(professorId) ?? [];
			linked.push(item);
			grouped.set(professorId, linked);
		}

		const employeesById = indexEmployees(JSON.parse(employeesResult.body), mode);
		const views = professors.map((professor) => {
			const employee = employeesById.get(String(professor.employeeId));
			if (!employee) throw new Error('Employee missing for professor');
			const view: JsonResource = {
				...professor,
				classes: grouped.get(String(professor._id)) ?? [],
				employeeName: employee.name,
			};
			if (employee.email) view.employeeEmail = employee.email;
			return view;
		});

		return {
			status: 200,
			contentType: 'application/json',
			headers,
			body: JSON.stringify(mode === 'collection' ? views : views[0]),
		};
	}
}

function employeeIdOf(body: Buffer | string | undefined): string | undefined {
	if (body === undefined) return undefined;
	const text = typeof body === 'string' ? body : body.toString('utf8');
	if (!text) return undefined;
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		return undefined;
	}
	if (!isObject(parsed) || typeof parsed.employeeId !== 'string' || !UUID.test(parsed.employeeId)) {
		return undefined;
	}
	return parsed.employeeId;
}

function indexEmployees(payload: unknown, mode: ProfessorsCompose): Map<string, JsonResource> {
	const records = mode === 'item' ? [payload] : payload;
	if (!Array.isArray(records)) throw new Error('Invalid employees payload');
	const indexed = new Map<string, JsonResource>();
	for (const item of records) {
		if (!isObject(item) || typeof item.id !== 'string' || !validEmployee(item)) continue;
		if (item.enabled === false) continue;
		indexed.set(item.id, item);
	}
	return indexed;
}
