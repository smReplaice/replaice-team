import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  DailyTask,
  DailyTaskSchema,
  TaskEodUpdate,
  TaskEodUpdateSchema,
  TaskPermissionConfig,
  TaskPermissionConfigSchema,
} from './tasks.schema';
import { Employee, EmployeeSchema } from '../employees/employee.schema';
import { NotificationModule } from '../notification/notification.module';
import { TasksService } from './tasks.service';
import { TasksController } from './tasks.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: DailyTask.name, schema: DailyTaskSchema },
      { name: TaskEodUpdate.name, schema: TaskEodUpdateSchema },
      { name: TaskPermissionConfig.name, schema: TaskPermissionConfigSchema },
      { name: Employee.name, schema: EmployeeSchema },
    ]),
    NotificationModule,
  ],
  providers: [TasksService],
  controllers: [TasksController],
  exports: [TasksService],
})
export class TasksModule {}
