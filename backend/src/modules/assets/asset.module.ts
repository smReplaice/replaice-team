import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Asset, AssetSchema, AssetHandover, AssetHandoverSchema } from './asset.schema';
import { AssetService } from './asset.service';
import { AssetController } from './asset.controller';
import { EmployeesModule } from '../employees/employees.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Asset.name, schema: AssetSchema },
      { name: AssetHandover.name, schema: AssetHandoverSchema },
    ]),
    EmployeesModule,
  ],
  providers: [AssetService],
  controllers: [AssetController],
  exports: [AssetService],
})
export class AssetModule {}
