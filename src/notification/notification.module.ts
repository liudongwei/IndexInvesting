import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotificationConfig } from './entities/notification-config.entity';
import { NotificationService } from './notification.service';
import { NotificationConfigController } from './notification-config.controller';
import { TradeSignalService } from './trade-signal.service';
import { TradeSignalController } from './trade-signal.controller';
import { MacroModule } from '../macro/macro.module';
import { Index } from '../indices/entities/index.entity';
import { IndexHistory } from '../indices/entities/index-history.entity';
import { IndicatorState } from '../indicators/entities/indicator-state.entity';
import { IndicatorSignal } from '../indicators/entities/indicator-signal.entity';
import { IndicatorValue } from '../indicators/entities/indicator-value.entity';
import { KLinePattern } from '../kline-patterns/entities/kline-pattern.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      NotificationConfig,
      Index,
      IndexHistory,
      IndicatorState,
      IndicatorSignal,
      IndicatorValue,
      KLinePattern,
    ]),
    MacroModule,
  ],
  controllers: [NotificationConfigController, TradeSignalController],
  providers: [NotificationService, TradeSignalService],
  exports: [NotificationService, TradeSignalService],
})
export class NotificationModule {}
