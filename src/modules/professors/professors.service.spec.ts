import { DownstreamService, DownstreamUnavailableError } from '../../common/http/downstream.service';
import { ProfessorsService } from './professors.service';

describe('ProfessorsService', () => {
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
	const linkedClass = {
		id: '33333333-3333-4333-8333-333333333333',
		professorId: professor._id,
		year: 2026,
		semester: 2,
		enabled: true,
		courseId: '11111111-1111-4111-8111-111111111111',
	};

	let professors: jest.Mocked<DownstreamService>;
	let classes: jest.Mocked<DownstreamService>;
	let employees: jest.Mocked<DownstreamService>;
	let service: ProfessorsService;

	beforeEach(() => {
		professors = { send: jest.fn() } as unknown as jest.Mocked<DownstreamService>;
		classes = { send: jest.fn() } as unknown as jest.Mocked<DownstreamService>;
		employees = { send: jest.fn() } as unknown as jest.Mocked<DownstreamService>;
		service = new ProfessorsService(professors, classes, employees, () => new Date('2026-11-24T15:00:00Z'));
	});

	it('repassa escrita que não é o POST do professor sem consultar classes nem employees', async () => {
		professors.send.mockResolvedValueOnce({
			status: 204,
			body: '',
			contentType: null,
			headers: {},
		});

		const response = await service.forward({
			method: 'DELETE',
			suffix: `/${professor._id}`,
			query: '',
		});

		expect(response.status).toBe(204);
		expect(classes.send).not.toHaveBeenCalled();
		expect(employees.send).not.toHaveBeenCalled();
	});

	it('lista vazia não consulta classes nem employees', async () => {
		professors.send.mockResolvedValueOnce({
			status: 200,
			body: '[]',
			contentType: 'application/json',
			headers: {},
		});

		const response = await service.forward({ method: 'GET', suffix: '', query: '' }, 'collection');

		expect(JSON.parse(response.body)).toEqual([]);
		expect(classes.send).not.toHaveBeenCalled();
		expect(employees.send).not.toHaveBeenCalled();
	});

	it('monta classes do semestre e o nome do funcionário, e omite o e-mail ausente', async () => {
		professors.send.mockResolvedValueOnce({
			status: 200,
			body: JSON.stringify([professor]),
			contentType: 'application/json',
			headers: {},
		});
		classes.send.mockResolvedValueOnce({
			status: 200,
			body: JSON.stringify([
				linkedClass,
				{ ...linkedClass, id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', professorId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
				{ ...linkedClass, id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', enabled: false },
				{ ...linkedClass, id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', semester: 1 },
			]),
			contentType: 'application/json',
			headers: {},
		});
		employees.send.mockResolvedValueOnce({
			status: 200,
			body: JSON.stringify([{ ...employee, email: undefined }]),
			contentType: 'application/json',
			headers: {},
		});

		const response = await service.forward({ method: 'GET', suffix: '', query: '' }, 'collection');
		const [view] = JSON.parse(response.body);

		expect(classes.send).toHaveBeenCalledWith(expect.objectContaining({
			path: '/api/v1/classes?year=2026&semester=2',
		}));
		expect(view.classes).toEqual([linkedClass]);
		expect(view.employeeName).toBe('Helena Costa');
		expect(view.employeeEmail).toBeUndefined();
	});

	it('no item filtra a turma pelo professor e inclui o e-mail', async () => {
		professors.send.mockResolvedValueOnce({
			status: 200,
			body: JSON.stringify(professor),
			contentType: 'application/json',
			headers: {},
		});
		classes.send.mockResolvedValueOnce({
			status: 200,
			body: JSON.stringify([linkedClass]),
			contentType: 'application/json',
			headers: {},
		});
		employees.send.mockResolvedValueOnce({
			status: 200,
			body: JSON.stringify(employee),
			contentType: 'application/json',
			headers: {},
		});

		const response = await service.forward(
			{ method: 'GET', suffix: `/${professor._id}`, query: '', professorId: professor._id },
			'item',
		);

		expect(classes.send).toHaveBeenCalledWith(expect.objectContaining({
			path: `/api/v1/classes?year=2026&semester=2&professorId=${professor._id}`,
		}));
		expect(employees.send).toHaveBeenCalledWith(expect.objectContaining({
			path: `/api/v1/employees/${professor.employeeId}`,
		}));
		expect(JSON.parse(response.body)).toMatchObject({
			employeeName: 'Helena Costa',
			employeeEmail: 'helena.costa@pucrs.br',
		});
	});

	it('semestre 1 em julho', async () => {
		service = new ProfessorsService(professors, classes, employees, () => new Date('2026-07-15T15:00:00Z'));
		professors.send.mockResolvedValueOnce({
			status: 200,
			body: JSON.stringify([professor]),
			contentType: 'application/json',
			headers: {},
		});
		classes.send.mockResolvedValueOnce({ status: 200, body: '[]', contentType: 'application/json', headers: {} });
		employees.send.mockResolvedValueOnce({
			status: 200,
			body: JSON.stringify([employee]),
			contentType: 'application/json',
			headers: {},
		});

		await service.forward({ method: 'GET', suffix: '', query: '' }, 'collection');

		expect(classes.send).toHaveBeenCalledWith(expect.objectContaining({
			path: '/api/v1/classes?year=2026&semester=1',
		}));
	});

	it('funcionário ausente na leitura vira 503 e não devolve o professor', async () => {
		professors.send.mockResolvedValueOnce({
			status: 200,
			body: JSON.stringify([professor]),
			contentType: 'application/json',
			headers: {},
		});
		classes.send.mockResolvedValueOnce({ status: 200, body: '[]', contentType: 'application/json', headers: {} });
		employees.send.mockResolvedValueOnce({ status: 200, body: '[]', contentType: 'application/json', headers: {} });

		const response = await service.forward({ method: 'GET', suffix: '', query: '' }, 'collection');

		expect(response.status).toBe(503);
		expect(JSON.parse(response.body).code).toBe('BFF-DEPENDENCY');
		expect(response.body).not.toContain(professor._id);
	});

	it('falha de classes vira 503', async () => {
		professors.send.mockResolvedValueOnce({
			status: 200,
			body: JSON.stringify(professor),
			contentType: 'application/json',
			headers: {},
		});
		classes.send.mockRejectedValueOnce(new DownstreamUnavailableError('classes', 'timeout'));
		employees.send.mockResolvedValueOnce({
			status: 200,
			body: JSON.stringify(employee),
			contentType: 'application/json',
			headers: {},
		});

		const response = await service.forward(
			{ method: 'GET', suffix: `/${professor._id}`, query: '', professorId: professor._id },
			'item',
		);

		expect(response.status).toBe(503);
		expect(JSON.parse(response.body).code).toBe('BFF-DEPENDENCY');
	});

	it('404 do professor sobe intacto', async () => {
		professors.send.mockResolvedValueOnce({
			status: 404,
			body: JSON.stringify({ code: 'not-found', detail: 'Professor not found.' }),
			contentType: 'application/json',
			headers: {},
		});

		const response = await service.forward(
			{ method: 'GET', suffix: `/${professor._id}`, query: '', professorId: professor._id },
			'item',
		);

		expect(response.status).toBe(404);
		expect(classes.send).not.toHaveBeenCalled();
		expect(employees.send).not.toHaveBeenCalled();
	});

	it('POST com funcionário ativo segue para o professors', async () => {
		employees.send.mockResolvedValueOnce({
			status: 200,
			body: JSON.stringify(employee),
			contentType: 'application/json',
			headers: {},
		});
		professors.send.mockResolvedValueOnce({
			status: 201,
			body: JSON.stringify(professor),
			contentType: 'application/json',
			headers: { location: `/api/v1/professors/${professor._id}` },
		});

		const response = await service.forward({
			method: 'POST',
			suffix: '',
			query: '',
			body: JSON.stringify({ employeeId: professor.employeeId, active: true, startDate: '2020-03-01', appointment: 'permanent' }),
		});

		expect(response.status).toBe(201);
		expect(professors.send).toHaveBeenCalled();
		expect(classes.send).not.toHaveBeenCalled();
	});

	it('POST com funcionário inativo não cria o professor', async () => {
		employees.send.mockResolvedValueOnce({
			status: 200,
			body: JSON.stringify({ ...employee, status: 'Inactive' }),
			contentType: 'application/json',
			headers: {},
		});

		const response = await service.forward({
			method: 'POST',
			suffix: '',
			query: '',
			body: JSON.stringify({ employeeId: professor.employeeId, active: true, startDate: '2020-03-01', appointment: 'permanent' }),
		});

		expect(response.status).toBe(409);
		expect(JSON.parse(response.body).code).toBe('BFF-EMPLOYEE-INACTIVE');
		expect(professors.send).not.toHaveBeenCalled();
	});

	it('POST com funcionário inexistente devolve o 404 e não cria', async () => {
		const missing = JSON.stringify({
			type: 'about:blank',
			title: 'Não encontrado',
			status: 404,
			detail: 'Employee não encontrado',
			code: 'not-found',
		});
		employees.send.mockResolvedValueOnce({
			status: 404,
			body: missing,
			contentType: 'application/problem+json',
			headers: {},
		});

		const response = await service.forward({
			method: 'POST',
			suffix: '',
			query: '',
			body: JSON.stringify({ employeeId: professor.employeeId, active: true, startDate: '2020-03-01', appointment: 'permanent' }),
		});

		expect(response.status).toBe(404);
		expect(response.body).toBe(missing);
		expect(professors.send).not.toHaveBeenCalled();
	});

	it('POST sem employeeId segue para o domínio', async () => {
		professors.send.mockResolvedValueOnce({
			status: 400,
			body: JSON.stringify({ code: 'validation', detail: 'employeeId is required' }),
			contentType: 'application/json',
			headers: {},
		});

		const response = await service.forward({
			method: 'POST',
			suffix: '',
			query: '',
			body: JSON.stringify({ active: true }),
		});

		expect(response.status).toBe(400);
		expect(employees.send).not.toHaveBeenCalled();
	});
});
