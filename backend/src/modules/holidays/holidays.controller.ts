import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ArrayMinSize, IsArray, IsBoolean, IsInt, IsOptional, IsString } from 'class-validator';
import { Type } from 'class-transformer';
import { HolidaysService } from './holidays.service';
import { Roles } from '../../common/decorators/roles.decorator';

class HolidayItemDto {
  @IsString() date: string;
  @IsString() name: string;
  @IsOptional() @IsBoolean() optional?: boolean;
}

class UpsertDto {
  @Type(() => Number) @IsInt() year: number;
  @IsArray() @ArrayMinSize(0) @Type(() => HolidayItemDto) holidays: HolidayItemDto[];
}

@ApiTags('holidays')
@ApiBearerAuth()
@Controller('holidays')
export class HolidaysController {
  constructor(private svc: HolidaysService) {}

  @Get()
  list(@Query('year') year?: string) {
    return this.svc.list(year ? Number(year) : undefined);
  }

  @Get('years')
  years() {
    return this.svc.listYears();
  }

  @Put()
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  upsert(@Body() dto: UpsertDto) {
    return this.svc.upsert(dto.year, dto.holidays);
  }
}
