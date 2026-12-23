'use client';

import type { JSX } from 'react';
import { LimitOrdersPage } from '@/components/bots/limit-orders.tsx';
import { OperatorOnly } from '@/components/operator-only.tsx';

/** The limit orders simulated on the funding trials' pairs (`/agents/lab/orders`). */
export default function OrdersRoute(): JSX.Element {
  return (
    <OperatorOnly>
      <LimitOrdersPage />
    </OperatorOnly>
  );
}
