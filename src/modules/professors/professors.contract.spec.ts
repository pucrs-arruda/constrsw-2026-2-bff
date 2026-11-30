import { request as rawRequest } from 'node:http';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { DownstreamService, DownstreamUnavailableError } from '../../common/http/downstream.service';
import { ProfessorsController } from './professors.controller';
import {
	PROFESSORS_CLASSES_DOWNSTREAM,
	PROFESSORS_CLOCK,
	PROFESSORS_DOWNSTREAM,
	PROFESSORS_EMPLOYEES_DOWNSTREAM,
	ProfessorsService,
} from './professors.service';

const professor = {
	_id: '55555555-5555-4555-8555-555555555555',
	enabled: true,
	employeeId: '6f1c2b9e-8d4a-4c3e-9b1a-2f5d7e8c9a01',
	active: true,
	startDate: '2020-03-01',
	appointment: 'permanent',
};
const employee = {
	id: professor.employeeId,
	enabled: true,
	name: 'Helena Costa',
	status: 'Active',
	email: 'helena.costa@pucrs.br',
};
const degreeId = '5e4f3c2b-1a0d-4e9f-8a7b-6c5d4e3f2a10';

describe('Proxy de professors', () => {
	let app: INestApplication;
	let sentProfessors: Array<Record<string, unknown>>;
	let sentClasses: Array<Record<string, unknown>>;
	let sentEmployees: Array<Record<string, unknown>>;
	let nextProfessors: unknown;
	let nextClasses: unknown;
	let nextEmployees: unknown;

	beforeEach(async () => {
		sentProfessors = [];
		sentClasses = [];
		sentEmployees = [];
		nextProfessors = {
			status: 200,
			body: JSON.stringify([professor]),
			contentType: 'application/json',
			headers: {},
		};
		nextClasses = { status: 200, body: '[]', contentType: 'application/json' };
		nextEmployees = {
			status: 200,
			body: JSON.stringify([employee]),
			contentType: 'application/json',
		};

		const downstream = (sent: Array<Record<string, unknown>>, next: () => unknown) =>
			({
				send: jest.fn(async (call: Record<string, unknown>) => {
					sent.push(call);
					const response = next();
					if (response instanceof Error) throw response;
					return response;
				}),
			}) as unknown as DownstreamService;

		const moduleRef = await Test.createTestingModule({
			controllers: [ProfessorsController],
			providers: [
				ProfessorsService,
				{ provide: PROFESSORS_DOWNSTREAM, useValue: downstream(sentProfessors, () => nextProfessors) },
				{ provide: PROFESSORS_CLASSES_DOWNSTREAM, useValue: downstream(sentClasses, () => nextClasses) },
				{ provide: PROFESSORS_EMPLOYEES_DOWNSTREAM, useValue: downstream(sentEmployees, () => nextEmployees) },
				{ provide: PROFESSORS_CLOCK, useValue: () => new Date('2026-11-24T15:00:00Z') },
			],
		}).compile();

		app = moduleRef.createNestApplication();
		await app.init();
	});

	afterEach(async () => {
		await app.close();
	});

	it('mapeia a coleção e preserva a query', async () => {
		await request(app.getHttpServer())
			.get('/api/v1/professors?appointment=permanent')
			.expect(200);

		expect(sentProfessors[0].path).toBe('/api/v1/professors?appointment=permanent');
		expect(sentClasses[0].bearerToken).toBeUndefined();
	});

	it('encaminha o Bearer para professors, classes e employees', async () => {
		await request(app.getHttpServer())
			.get('/api/v1/professors')
			.set('authorization', 'Bearer token-do-usuario')
			.expect(200);

		expect(sentProfessors[0].bearerToken).toBe('token-do-usuario');
		expect(sentClasses[0].bearerToken).toBe('token-do-usuario');
		expect(sentEmployees[0].bearerToken).toBe('token-do-usuario');
	});

	it('alcança item, graus e grau', async () => {
		const server = app.getHttpServer();
		nextProfessors = { status: 200, body: JSON.stringify(professor), contentType: 'application/json' };
		nextEmployees = { status: 200, body: JSON.stringify(employee), contentType: 'application/json' };
		await request(server).get(`/api/v1/professors/${professor._id}`).expect(200);

		nextProfessors = { status: 200, body: '[]', contentType: 'application/json' };
		await request(server).get(`/api/v1/professors/${professor._id}/academic-degrees`).expect(200);
		await request(server)
			.get(`/api/v1/professors/${professor._id}/academic-degrees/${degreeId}`)
			.expect(200);

		expect(sentProfessors.map((call) => call.path)).toEqual([
			`/api/v1/professors/${professor._id}`,
			`/api/v1/professors/${professor._id}/academic-degrees`,
			`/api/v1/professors/${professor._id}/academic-degrees/${degreeId}`,
		]);
		expect(sentClasses).toHaveLength(1);

		nextProfessors = { status: 201, body: '{}', contentType: 'application/json' };
		await request(server)
			.post(`/api/v1/professors/${professor._id}/academic-degrees`)
			.send({ level: 'mestrado', field: 'computação', institution: 'PUCRS', year: 2018 })
			.expect(201);
		expect(sentEmployees).toHaveLength(1);
		expect(sentProfessors.at(-1)?.path).toBe(`/api/v1/professors/${professor._id}/academic-degrees`);
	});

	it('repassa a recusa do domínio no PUT', async () => {
		const problem = '{"code":"conflict","detail":"employeeId already used"}\n';
		nextProfessors = { status: 409, body: problem, contentType: 'application/problem+json' };

		const response = await request(app.getHttpServer())
			.put(`/api/v1/professors/${professor._id}`)
			.send({ employeeId: professor.employeeId, active: true, startDate: '2020-03-01', appointment: 'permanent' })
			.expect(409);

		expect(response.text).toBe(problem);
		expect(sentEmployees).toHaveLength(0);
	});

	it('cria quando o funcionário está ativo e devolve 204 sem corpo', async () => {
		nextEmployees = { status: 200, body: JSON.stringify(employee), contentType: 'application/json' };
		nextProfessors = {
			status: 201,
			body: JSON.stringify(professor),
			contentType: 'application/json',
			headers: { location: `/api/v1/professors/${professor._id}` },
		};

		const created = await request(app.getHttpServer())
			.post('/api/v1/professors')
			.send({ employeeId: professor.employeeId, active: true, startDate: '2020-03-01', appointment: 'permanent' })
			.expect(201);

		expect(created.headers.location).toBe(`/api/v1/professors/${professor._id}`);
		expect(JSON.parse(sentProfessors[0].body as string).employeeId).toBe(professor.employeeId);

		nextProfessors = { status: 204, body: '', contentType: null };
		const removed = await request(app.getHttpServer())
			.delete(`/api/v1/professors/${professor._id}`)
			.expect(204);
		expect(removed.text).toBe('');
	});

	it('recusa POST de funcionário inativo ou inexistente sem chamar professors', async () => {
		nextEmployees = {
			status: 200,
			body: JSON.stringify({ ...employee, status: 'Inactive' }),
			contentType: 'application/json',
		};
		const inactive = await request(app.getHttpServer())
			.post('/api/v1/professors')
			.send({ employeeId: professor.employeeId, active: true, startDate: '2020-03-01', appointment: 'permanent' })
			.expect(409);
		expect(inactive.body.code).toBe('BFF-EMPLOYEE-INACTIVE');

		nextEmployees = {
			status: 404,
			body: JSON.stringify({ code: 'not-found', detail: 'Employee não encontrado' }),
			contentType: 'application/problem+json',
		};
		await request(app.getHttpServer())
			.post('/api/v1/professors')
			.send({ employeeId: professor.employeeId, active: true, startDate: '2020-03-01', appointment: 'permanent' })
			.expect(404);

		expect(sentProfessors).toHaveLength(0);
	});

	it('traduz professors fora do ar em 503 BFF-DEPENDENCY', async () => {
		nextProfessors = new DownstreamUnavailableError('professors', 'circuito aberto');

		const response = await request(app.getHttpServer()).get('/api/v1/professors').expect(503);

		expect(response.headers['content-type']).toContain('application/problem+json');
		expect(response.body.code).toBe('BFF-DEPENDENCY');
	});

	it('rejeita GET com corpo e identificador com ponto', async () => {
		await request(app.getHttpServer()).get('/api/v1/professors').send({ unexpected: true }).expect(400);
		expect(sentProfessors).toHaveLength(0);

		await app.listen(0, '127.0.0.1');
		const port = app.getHttpServer().address().port;
		const status = await new Promise<number>((resolve, reject) => {
			const pending = rawRequest(
				{ host: '127.0.0.1', port, path: `/api/v1/professors/${professor._id}/academic-degrees/%2e%2e` },
				(response) => {
					response.resume();
					response.on('end', () => resolve(response.statusCode!));
				},
			);
			pending.on('error', reject);
			pending.end();
		});
		expect(status).toBe(400);
	});
});
