import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsArray, IsOptional, IsString } from 'class-validator';
import { DepartmentsService } from './departments.service';
import { Roles } from '../../common/decorators/roles.decorator';

class CreateDeptDto {
  @IsString() code: string;
  @IsString() name: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() headEmployeeId?: string;
}

class CreateLocationDto {
  @IsString() code: string;
  @IsString() name: string;
  @IsOptional() @IsString() city?: string;
  @IsOptional() @IsString() timezone?: string;
  @IsOptional() @IsArray() ipRanges?: string[];
}

@ApiTags('organization')
@ApiBearerAuth()
@Controller()
export class DepartmentsController {
  constructor(private org: DepartmentsService) {}

  @Get('departments')
  list() {
    return this.org.listDepartments();
  }

  @Post('departments')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  create(@Body() dto: CreateDeptDto) {
    return this.org.createDepartment(dto);
  }

  @Patch('departments/:id')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  update(@Param('id') id: string, @Body() patch: Record<string, any>) {
    return this.org.updateDepartment(id, patch);
  }

  @Get('locations')
  listLocations() {
    return this.org.listLocations();
  }

  @Post('locations')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  createLocation(@Body() dto: CreateLocationDto) {
    return this.org.createLocation(dto);
  }

  @Patch('locations/:id')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  updateLocation(@Param('id') id: string, @Body() patch: Record<string, any>) {
    return this.org.updateLocation(id, patch);
  }
}
