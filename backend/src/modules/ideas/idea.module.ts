import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Idea, IdeaSchema, QuarterlyIdeaAward, QuarterlyIdeaAwardSchema } from './idea.schema';
import { IdeaService } from './idea.service';
import { IdeaController } from './idea.controller';
import { EmployeesModule } from '../employees/employees.module';
import { UsersModule } from '../users/users.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Idea.name, schema: IdeaSchema },
      { name: QuarterlyIdeaAward.name, schema: QuarterlyIdeaAwardSchema },
    ]),
    EmployeesModule,
    UsersModule,
  ],
  providers: [IdeaService],
  controllers: [IdeaController],
  exports: [IdeaService],
})
export class IdeaModule {}
