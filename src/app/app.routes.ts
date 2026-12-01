import { Routes } from '@angular/router';
import { Evaluate } from './evaluate/evaluate';
import { Stocks } from './stocks/stocks';

export const routes: Routes = [
  { path: '', component: Stocks, title: 'Stocks' },
  { path: 'evaluate', component: Evaluate, title: 'Evaluate' },
];
