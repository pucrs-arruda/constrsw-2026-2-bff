import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { HealthController } from './common/health/health.controller';
import { HttpMetrics, MetricsController } from './common/health/http-metrics';
import { ClassesModule } from './modules/classes/classes.module';
import { CoursesModule } from './modules/courses/courses.module';
import { EmployeesModule } from './modules/employees/employees.module';
import { LessonsModule } from './modules/lessons/lessons.module';
import { ProfessorsModule } from './modules/professors/professors.module';
import { ReservationsModule } from './modules/reservations/reservations.module';
import { ResourcesModule } from './modules/resources/resources.module';
import { RoomsModule } from './modules/rooms/rooms.module';
import { StudentsModule } from './modules/students/students.module';

/**
 * Raiz da aplicação.
 *
 * **Arquivo compartilhado pelos nove grupos:** cada um acrescenta aqui uma linha de `import` e o
 * próprio módulo em `imports`. É o único ponto do BFF em que o trabalho de dois grupos se cruza,
 * então mantenha a lista em ordem alfabética — merge de linhas vizinhas é o que mais gera
 * conflito bobo.
 */
@Module({
	imports: [
		ConfigModule.forRoot({ isGlobal: true }),
		ClassesModule,
		CoursesModule,
		EmployeesModule,
		LessonsModule,
		ProfessorsModule,
		ReservationsModule,
		ResourcesModule,
		RoomsModule,
		StudentsModule,
	],
	controllers: [HealthController, MetricsController],
	providers: [HttpMetrics],
})
export class AppModule {}
