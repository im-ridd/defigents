'use client';

import type { SwapReferralPersonView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { ListTable, ListTableButton } from '@/components/list-table.tsx';
import { RefreshError } from '@/components/refresh-error.tsx';
import { Empty, Section, TextButton } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatDate, formatUsd } from '@/lib/format.ts';
import { personText, sharePercent } from '@/lib/swap-referrals.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { PercentForm } from './percent-form.tsx';
import { PersonSheet } from './person-sheet.tsx';

const ALL_BPS = 10_000;
const COLUMNS = '@xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_9rem_8rem]';

function PersonRow({ person, onOpen }: Readonly<{ person: SwapReferralPersonView; onOpen: () => void }>): JSX.Element {
  const { name, status, swaps, dueUsd, lastPaidAt } = person;
  const paid = lastPaidAt === null ? null : formatDate(lastPaidAt);
  return (
    <ListTableButton columns={COLUMNS} label={name} onOpen={onOpen}>
      <div className="min-w-0">
        <p className="truncate font-medium text-ink">{name}</p>
        <p className="text-xs text-sub @xl:hidden">
          {personText(status, swaps)}
          {paid === null ? '' : `, last paid ${paid}`}
        </p>
      </div>
      <p className="hidden text-ink @xl:block">{personText(status, swaps)}</p>
      <p className="hidden text-right text-sub @xl:block">{paid ?? 'Never'}</p>
      <p className="text-right">
        {status === 'waiting' ? (
          <span className="text-warn">To approve</span>
        ) : (
          <>
            <span className="font-medium text-ink tabular-nums">{formatUsd(dueUsd)}</span>
            <span className="block text-xs text-sub @xl:hidden">to pay</span>
          </>
        )}
      </p>
    </ListTableButton>
  );
}

/** Who to pay for the people they brought, how much and where. The app only keeps the account. */
export function ReferralBook(): JSX.Element {
  const book = useApiData(api.swapReferralBook, cacheKey('swap-referral-book'));
  const { data, reload } = book;
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const open = data?.people.find(({ id }) => id === openId);
  return (
    <Section
      title="Who to pay"
      actions={
        data && !editing ? (
          <TextButton
            onClick={() => {
              setEditing(true);
            }}
          >
            Change the {sharePercent(data.shareBps)}
          </TextButton>
        ) : null
      }
    >
      <RefreshError requests={[book]} className="mb-3" />
      {data && editing ? (
        <div className="mb-5">
          <PercentForm
            label="The part of our fee for who invites, in %"
            hint="It holds from the next swaps: those already in the book keep theirs."
            nowBps={data.shareBps}
            maxBps={ALL_BPS}
            choose={api.chooseReferralShare}
            onSaved={() => {
              setEditing(false);
              void reload();
            }}
            onCancel={() => {
              setEditing(false);
            }}
          />
        </div>
      ) : null}
      {data?.people.length === 0 ? <Empty>Nobody has a link yet.</Empty> : null}
      {data === undefined || data.people.length === 0 ? null : (
        <ListTable
          columns={COLUMNS}
          head={[
            { label: 'Who invites' },
            { label: 'Swaps', align: 'left' },
            { label: 'Last paid' },
            { label: 'To pay' },
          ]}
        >
          {data.people.map((person) => (
            <PersonRow
              key={person.id}
              person={person}
              onOpen={() => {
                setOpenId(person.id);
              }}
            />
          ))}
        </ListTable>
      )}
      {open ? (
        <PersonSheet
          person={open}
          onChanged={() => {
            setOpenId(null);
            void reload();
          }}
          onClose={() => {
            setOpenId(null);
          }}
        />
      ) : null}
    </Section>
  );
}
