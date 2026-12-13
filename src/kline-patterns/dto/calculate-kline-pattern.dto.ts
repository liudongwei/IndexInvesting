import { IsUUID, IsOptional, IsDateString, IsArray, ArrayNotEmpty, IsBoolean } from 'class-validator';

export class CalculateKLinePatternDto {
  @IsOptional()
  @IsDateString()
  tradeDate?: string;

  @IsOptional()
  @IsUUID()
  indexId?: string;

  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  indexIds?: string[];

  /** 是否将试算结果覆盖写入数据库（默认 false = 只读试算，避免污染正式库） */
  @IsOptional()
  @IsBoolean()
  saveToDb?: boolean;
}
