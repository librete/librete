import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { Stats } from './models';

@Injectable({ providedIn: 'root' })
export class StatsService {
  private readonly http = inject(HttpClient);

  get(year = new Date().getFullYear()): Promise<Stats> {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const params = new HttpParams().set('year', year).set('tz', tz);
    return firstValueFrom(this.http.get<Stats>('/api/stats/', { params }));
  }
}
