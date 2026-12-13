import {
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { TradeSignalService } from './trade-signal.service';
import type { SignalSession } from './trade-signal.engine';

@ApiTags('买卖信号推送')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('trade-signals')
export class TradeSignalController {
  constructor(private readonly tradeSignalService: TradeSignalService) {}

  @Get('preview')
  @ApiOperation({ summary: '预览指定日期和时段的 S/A 级买卖信号与飞书卡片' })
  async preview(
    @Query('date') date?: string,
    @Query('session') session?: string,
  ) {
    if (session === 'intraday') {
      const data = await this.tradeSignalService.scanIntradaySignals({
        requireTodayQuote: false,
      });
      return { success: true, data };
    }
    const validSession: SignalSession =
      session === 'post_close' || session === 'pre_market' || session === 'all'
        ? session
        : 'all';
    const data = await this.tradeSignalService.scanSignals({
      date: date || undefined,
      session: validSession,
    });
    return { success: true, data };
  }

  @Post('notify')
  @ApiOperation({ summary: '手动触发一次买卖信号飞书推送（支持盘中实时/盘后/盘前）' })
  async notify(@Body() body?: { date?: string; session?: SignalSession }) {
    try {
      if (body?.session === 'intraday') {
        const { message, result } = await this.tradeSignalService.notifyIntradayTradeSignals({
          forcePush: true,
          requireTodayQuote: false,
        });
        return { success: true, message, data: result };
      }
      const validSession: SignalSession =
        body?.session === 'post_close' || body?.session === 'pre_market' || body?.session === 'all'
          ? body.session
          : 'post_close';
      const { message, result } = await this.tradeSignalService.notifyTradeSignals({
        date: body?.date || undefined,
        session: validSession,
      });
      return { success: true, message, data: result };
    } catch (e: any) {
      throw new HttpException(e.message || '推送失败', HttpStatus.BAD_REQUEST);
    }
  }

  @Get('etf-mappings')
  @ApiOperation({ summary: '获取全部活跃指数及其代表性 ETF 映射' })
  async listEtfMappings() {
    const data = await this.tradeSignalService.listEtfMappings();
    return { success: true, total: data.length, data };
  }

  @Patch('etf-mappings/:indexId')
  @ApiOperation({ summary: '更新单只指数的代表性场内 ETF 映射' })
  async updateEtfMapping(
    @Param('indexId', ParseUUIDPipe) indexId: string,
    @Body() body: { etfCode?: string; etfName?: string },
  ) {
    const data = await this.tradeSignalService.updateEtfMapping(indexId, body);
    return { success: true, data };
  }

  @Post('bootstrap-all')
  @ApiOperation({ summary: '为全部活跃指数开启 K 线形态参与并补齐默认 ETF 映射' })
  async bootstrapAll() {
    const data = await this.tradeSignalService.enableAllActiveForSignalsAndSeedEtfs();
    return { success: true, data };
  }
}
