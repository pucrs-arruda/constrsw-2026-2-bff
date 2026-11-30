import Ajv from 'ajv/dist/2020';
import addFormats from 'ajv-formats';

const ajv = new Ajv({ strict: false, allErrors: false });
addFormats(ajv);

const professorSchema = {
	type: 'object',
	additionalProperties: false,
	required: ['_id', 'enabled', 'employeeId', 'active', 'startDate', 'appointment'],
	properties: {
		_id: { type: 'string', format: 'uuid' },
		enabled: { type: 'boolean' },
		employeeId: { type: 'string', format: 'uuid' },
		active: { type: 'boolean' },
		startDate: { type: 'string', format: 'date' },
		appointment: { enum: ['permanent', 'substitute', 'visiting'] },
	},
};

// Aberto de propósito: o serviço classes devolve courseId, seats e as datas além do vínculo.
const classSchema = {
	type: 'object',
	required: ['id', 'professorId', 'year', 'semester', 'enabled'],
	properties: {
		id: { type: 'string', format: 'uuid' },
		professorId: { type: 'string', format: 'uuid' },
		year: { type: 'integer' },
		semester: { type: 'integer' },
		enabled: { type: 'boolean' },
	},
};

const employeeSchema = {
	type: 'object',
	required: ['id', 'name', 'enabled', 'status'],
	properties: {
		id: { type: 'string', format: 'uuid' },
		name: { type: 'string', minLength: 1 },
		enabled: { type: 'boolean' },
		status: { enum: ['Active', 'Inactive'] },
		email: { type: 'string', format: 'email' },
	},
};

export const validProfessor = ajv.compile(professorSchema);
export const validClass = ajv.compile(classSchema);
export const validEmployee = ajv.compile(employeeSchema);
