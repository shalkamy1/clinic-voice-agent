import { Module, type DynamicModule } from '@nestjs/common';
import { AccountController } from './account/account.controller';
import { AccountService } from './account/account.service';
import { AiController } from './ai/ai.controller';
import { CallsService } from './ai/calls.service';
import { ProposalsService } from './ai/proposals.service';
import { Clock, SystemClock } from './clock';
import { CONFIG, type Config } from './config';
import { DashboardController } from './dashboard/dashboard.controller';
import { DashboardService } from './dashboard/dashboard.service';
import { Database } from './database';
import { HealthController } from './health.controller';
import { TasksController } from './follow-up/tasks.controller';
import { TasksService } from './follow-up/tasks.service';
import { CleanupJob } from './session/cleanup.job';
import { ManagerPatientsController, PatientsController } from './patients/patients.controller';
import { PatientsService } from './patients/patients.service';
import { SessionController } from './session/session.controller';
import { SessionService } from './session/session.service';
import { ManagerSettingsController, SettingsController } from './settings/settings.controller';
import { SettingsService } from './settings/settings.service';

@Module({})
export class AppModule {
  static with(config: Config, clock: Clock = new SystemClock(config.testNow)): DynamicModule {
    return {
      module: AppModule,
      controllers: [
        HealthController,
        SessionController,
        AccountController,
        DashboardController,
        PatientsController,
        ManagerPatientsController,
        TasksController,
        SettingsController,
        ManagerSettingsController,
        AiController,
      ],
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: Clock, useValue: clock },
        Database,
        SessionService,
        AccountService,
        CleanupJob,
        DashboardService,
        PatientsService,
        TasksService,
        SettingsService,
        CallsService,
        ProposalsService,
      ],
    };
  }
}
