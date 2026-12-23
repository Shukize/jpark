-- J Park Hotel — PostgreSQL schema
-- Idempotent: safe to re-run on every deploy.

-- ── Shared trigger function ──────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ── Internal staff messages ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS messages (
  id          SERIAL PRIMARY KEY,
  from_id     VARCHAR(50)  NOT NULL,
  from_name   VARCHAR(100) NOT NULL,
  from_role   VARCHAR(20)  NOT NULL,
  subject     TEXT         NOT NULL,
  body        TEXT         NOT NULL,
  to_all      BOOLEAN      NOT NULL DEFAULT FALSE,
  to_ids      TEXT[]       NOT NULL DEFAULT '{}',
  to_names    TEXT[]       NOT NULL DEFAULT '{}',
  read_by     TEXT[]       NOT NULL DEFAULT '{}',
  reported_by TEXT[]       NOT NULL DEFAULT '{}',
  lang        VARCHAR(10),
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

ALTER TABLE messages ADD COLUMN IF NOT EXISTS reported_by TEXT[] NOT NULL DEFAULT '{}';

-- updated_at + trigger exist so routes/messages.js can answer its 10s poll with
-- a cheap version fingerprint instead of re-sending every memo (see the comment
-- there). The trigger is what makes a read-stamp or an edit move the
-- fingerprint; COUNT(*) alongside it covers deletes.
ALTER TABLE messages ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DROP TRIGGER IF EXISTS trg_messages_updated_at ON messages;
CREATE TRIGGER trg_messages_updated_at
  BEFORE UPDATE ON messages
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── Service requests (housekeeping, maintenance, dining, front-desk) ─────────
CREATE TABLE IF NOT EXISTS service_requests (
  id          SERIAL PRIMARY KEY,
  guest_id    VARCHAR(100) NOT NULL,
  guest_name  VARCHAR(100) NOT NULL DEFAULT 'Guest',
  room_number VARCHAR(10)  NOT NULL,
  type        VARCHAR(50)  NOT NULL,
  kind        VARCHAR(20)  NOT NULL DEFAULT 'service',  -- service | order | concierge
  title_key   VARCHAR(100),
  title       TEXT,
  items       JSONB        NOT NULL DEFAULT '[]',
  deliver_at  VARCHAR(20),
  total       NUMERIC(10,2),
  note        TEXT,
  lang        VARCHAR(10)  DEFAULT 'en',
  -- Did this guest's details match a real booking at sign-in? OTA and walk-in
  -- guests can use the portal without matching (see auth.js guest-login), so
  -- the front desk is shown which ones to check against the register.
  guest_verified BOOLEAN   NOT NULL DEFAULT FALSE,
  booking_ref VARCHAR(100),
  status      VARCHAR(20)  NOT NULL DEFAULT 'pending',  -- pending | progress | done | cancelled
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_service_requests_updated_at ON service_requests;
CREATE TRIGGER trg_service_requests_updated_at
  BEFORE UPDATE ON service_requests
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── Physical room inventory ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS rooms (
  id          SERIAL PRIMARY KEY,
  room_number VARCHAR(10)  NOT NULL UNIQUE,
  room_type   VARCHAR(50)  NOT NULL,
  active      BOOLEAN      NOT NULL DEFAULT TRUE
);

INSERT INTO rooms (room_number, room_type) VALUES
  ('101', 'Deluxe'), ('102', 'Deluxe'), ('201', 'Deluxe'), ('202', 'Deluxe'),
  ('204', 'Superior'), ('301', 'Superior'), ('302', 'Superior'),
  ('312', 'Suite'), ('401', 'Suite'), ('402', 'Suite'), ('508', 'Suite')
ON CONFLICT (room_number) DO NOTHING;

-- ── OTA webhook bookings (channel-manager sync) ──────────────────────────────
CREATE TABLE IF NOT EXISTS bookings (
  id          SERIAL PRIMARY KEY,
  room_id     INTEGER      REFERENCES rooms(id),
  room_type   VARCHAR(50)  NOT NULL,
  guest_name  VARCHAR(100),
  check_in    DATE         NOT NULL,
  check_out   DATE         NOT NULL,
  source      VARCHAR(30)  NOT NULL DEFAULT 'direct',
  ota_ref     VARCHAR(100),
  status      VARCHAR(20)  NOT NULL DEFAULT 'confirmed',
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bookings_room_dates
  ON bookings (room_id, check_in, check_out);

CREATE UNIQUE INDEX IF NOT EXISTS uq_bookings_source_ref
  ON bookings (source, ota_ref) WHERE ota_ref IS NOT NULL;

-- ── Employee roster (auth + shift board) ────────────────────────────────────
CREATE TABLE IF NOT EXISTS employees (
  id            VARCHAR(50)  PRIMARY KEY,
  name          VARCHAR(100) NOT NULL,
  email         VARCHAR(150),
  role          VARCHAR(30)  NOT NULL DEFAULT 'frontdesk',
  status        VARCHAR(20)  NOT NULL DEFAULT 'off_shift',
  shift         VARCHAR(50),
  phone         VARCHAR(40),
  username      VARCHAR(50)  UNIQUE,
  password_hash TEXT,
  active        BOOLEAN      NOT NULL DEFAULT TRUE,
  avatar        TEXT,
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- Add columns that were introduced after the initial schema deploy.
ALTER TABLE employees ADD COLUMN IF NOT EXISTS username             VARCHAR(50)  UNIQUE;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS password_hash        TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS active               BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS avatar               TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS avatar_updated_at    TIMESTAMPTZ;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;

DROP TRIGGER IF EXISTS trg_employees_updated_at ON employees;
CREATE TRIGGER trg_employees_updated_at
  BEFORE UPDATE ON employees
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 'e_ploy'/'e_kenji' (Ploy Srisai / Kenji Watanabe) were demo roster rows,
-- retired permanently per owner request — see migrate.js's
-- removeHousekeeping(), which also deletes them on every boot so they can
-- never be silently re-seeded after being removed via the Staff panel.
INSERT INTO employees (id, name, email, role, status, shift, phone) VALUES
  ('u_admin',  'Hotel Admin',    'hadmin@jpark.hotel',    'admin',     'on_shift',  '09:00–18:00', '+66 2 100 2000'),
  ('u_staff',  'Front Desk',     'fdesk@jpark.hotel',     'frontdesk', 'on_shift',  '07:00–15:00', '+66 2 100 2001')
ON CONFLICT (id) DO NOTHING;

-- Migrate existing seed emails to initiallastname format (idempotent)
UPDATE employees SET email = 'hadmin@jpark.hotel'    WHERE id = 'u_admin'  AND email IN ('hotel.admin@jpark.hotel', 'h.admin@jpark.hotel');
UPDATE employees SET email = 'fdesk@jpark.hotel'     WHERE id = 'u_staff'  AND email IN ('front.desk@jpark.hotel',  'f.desk@jpark.hotel');

-- ── Guest bookings (OTA + direct; used for guest portal login) ───────────────
CREATE TABLE IF NOT EXISTS guest_bookings (
  id            TEXT         PRIMARY KEY DEFAULT gen_random_uuid()::text,
  ref           TEXT         UNIQUE NOT NULL,
  channel       VARCHAR(30)  NOT NULL DEFAULT 'direct',
  channel_name  VARCHAR(100),
  channel_email VARCHAR(150),
  guest_name    VARCHAR(100) NOT NULL,
  guest_last_name VARCHAR(100),
  guest_email   VARCHAR(150),
  guest_phone   VARCHAR(50),
  room          VARCHAR(50),
  check_in      DATE         NOT NULL,
  check_out     DATE         NOT NULL,
  nights        INTEGER      NOT NULL DEFAULT 1,
  adults        INTEGER      NOT NULL DEFAULT 1,
  children      INTEGER      NOT NULL DEFAULT 0,
  total         NUMERIC(10,2),
  currency      VARCHAR(10)  DEFAULT 'THB',
  status        VARCHAR(30)  NOT NULL DEFAULT 'confirmed',
  lang          VARCHAR(10)  DEFAULT 'en',
  confirmation  TEXT,
  read_by       TEXT[]       NOT NULL DEFAULT '{}',
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_guest_bookings_updated_at ON guest_bookings;
CREATE TRIGGER trg_guest_bookings_updated_at
  BEFORE UPDATE ON guest_bookings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Payment columns (online booking + the payment gateway). NULL / 'n/a' for
-- OTA and manual bookings, which never go through the site's own payment flow.
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_provider  VARCHAR(20);
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_method    VARCHAR(20);
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_status    VARCHAR(20) NOT NULL DEFAULT 'n/a';
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_charge_id VARCHAR(100);

/* ── The full gateway answer ─────────────────────────────────────────────
   The four columns above record THAT a payment happened. These record WHAT
   happened — the detail a front desk needs to answer "which card was this?",
   an accountant needs to reconcile a bank statement, and a guest needs on a
   receipt.

   All of it already exists on the charge object the adapter holds in a local
   variable; until now it was read for a status and thrown away. Every column
   here is NULLABLE with NO DEFAULT on purpose: every historical booking,
   every OTA / manual / day-use row and every pay-at-check-in row must keep
   reading as NULL rather than as a zeroed-out payment.

   These are ALTER TABLE ... ADD COLUMN IF NOT EXISTS, never a CREATE TABLE
   column list. CREATE TABLE IF NOT EXISTS silently does nothing on a table
   that already exists, so a column added inside one never appears on a live
   database — the exact drift that broke every guest request for weeks
   (2026-07-23).

   Money is stored in THB, not Omise's satang: the adapter divides by 100
   once, at the edge, so nothing downstream has to remember the unit. */
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_amount          NUMERIC(10,2);
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_currency        VARCHAR(10);
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_fee             NUMERIC(10,2);
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_fee_vat         NUMERIC(10,2);
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_net             NUMERIC(10,2);
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_refunded_amount NUMERIC(10,2);
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_paid_at         TIMESTAMPTZ;
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_transaction_id  VARCHAR(100);

-- Card facts. `payment_card_last4` is the MOST of a card number that exists
-- anywhere in this system: Omise.js tokenises in the guest's browser, so the
-- full number never reaches this server and storing it would breach PCI-DSS
-- even if it did. Brand + last 4 + expiry + issuing bank is the complete set
-- a merchant is ever given.
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_card_brand   VARCHAR(30);
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_card_last4   VARCHAR(4);
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_card_expiry  VARCHAR(7);
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_card_bank    VARCHAR(120);
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_card_country VARCHAR(2);
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_card_funding VARCHAR(20);

-- 'not_required' | 'pending' | 'passed' | 'failed'. A 3-D Secure challenge the
-- guest abandoned is the difference between "the bank said no" and "the guest
-- walked away", and only this tells them apart.
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_3ds VARCHAR(20);

-- Verbatim from the gateway, never rewritten. The guest is shown a kind
-- sentence; staff need the real code to talk to the acquirer.
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_failure_code    VARCHAR(50);
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_failure_message TEXT;

-- TRUE = real money. A test-key charge is indistinguishable from a live one
-- in every other column, so without this a test booking reads as income.
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_livemode BOOLEAN;

/* ── What the stay cost, and what taking the payment cost ────────────────
   `total` is, and stays, THE AMOUNT THE GUEST IS CHARGED — it is what the
   confirmation email quotes, what the receipt totals, and what must equal
   payment_amount. Nothing that reads it needs to change.

   These two split that number into its parts, so "the guest paid 5,776" can
   always be told back apart into "the room was 5,550 and the card fee was
   226" without re-deriving anything:

     room_total         the accommodation charge — the money the hotel earns,
                        and the figure every rate, override and surcharge in
                        lib/rateOverrides.js actually produces
     payment_surcharge  the acquirer's fee (plus VAT on that fee) passed on to
                        the guest, so the hotel nets room_total in full.
                        See backend/lib/paymentFees.js for the arithmetic.

   room_total + payment_surcharge = total, always. For a booking with no
   surcharge — pay-at-check-in, or the surcharge switched off — the surcharge
   is 0.00 and room_total equals total.

   NULLABLE with no default, like every payment column above: an OTA row, a
   manually keyed row and every booking taken before this existed must read
   as "not broken down" rather than as a zero-value room with a zero fee.
   Readers fall back to `total` when room_total is NULL.

   ── AGGREGATING A GROUP: these two are the OPPOSITE of payment_amount ────
   Every row of a multi-room booking carries the SAME payment_amount, because
   the whole cart is one charge — so a report that sums payment_amount across
   a group multiplies the money by the room count, and must GROUP BY
   payment_charge_id instead.

   room_total and payment_surcharge are the other way round: each row holds
   its OWN share, and the one fee charged for the cart is split across them
   (backend/lib/paymentFees.js's allocateSurcharge, exact to the satang). So
   these two are SUMMED across a group, exactly like `total`, and summing
   them is what makes the receipt's accommodation and fee lines add up to the
   amount the card was actually charged.

   If a payment closes UNPAID (an expired PromptPay QR, an abandoned 3-D
   Secure), backend/paymentReconciler.js's markUnpaid() resets total back to
   room_total and zeroes the surcharge: the guest will settle at the front
   desk, where there is no gateway fee to recover. */
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS room_total        NUMERIC(10,2);
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_surcharge NUMERIC(10,2);

/* ── Settlement: when the money actually reaches the bank ────────────────
   "The guest paid" and "the hotel has the money" are different days. Omise
   captures a charge immediately (payment_paid_at) but holds the funds through
   a settlement window before they become withdrawable
   (payment_transferable_at), and only then does a transfer move them to the
   hotel's bank account (payment_transfer_paid_at).

   Kept as columns rather than being re-derived from the gateway on every view
   because settlement is what an owner reconciles a bank statement against,
   and the answer must survive the gateway being unreachable. Populated by the
   settlement refresh in lib/paymentsLedger.js, not at charge time — none of
   it exists yet when the guest pays. */
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_transferable_at    TIMESTAMPTZ;
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_transfer_id        VARCHAR(100);
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_transfer_sent_at   TIMESTAMPTZ;
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_transfer_paid_at   TIMESTAMPTZ;
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_transfer_bank      VARCHAR(120);
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_transfer_last4     VARCHAR(8);

-- The whole sanitised charge object, for the receipt and for anything the
-- columns above did not anticipate. NULL means "never captured", which is
-- exactly what the backfill scans for — so it must have no DEFAULT.
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_detail    JSONB;
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS payment_detail_at TIMESTAMPTZ;

-- Only the rows the backfill has to visit. A plain scan of the whole booking
-- history on every run is the shape of egress that took the API down once.
CREATE INDEX IF NOT EXISTS idx_guest_bookings_payment_detail_missing
  ON guest_bookings (payment_charge_id)
  WHERE payment_charge_id IS NOT NULL AND payment_detail IS NULL;

-- Paid rows whose settlement has not been resolved yet — the working set for
-- the settlement refresh.
CREATE INDEX IF NOT EXISTS idx_guest_bookings_payment_unsettled
  ON guest_bookings (payment_paid_at)
  WHERE payment_status = 'paid' AND payment_transfer_paid_at IS NULL;

-- Set TRUE when a booking was taken while "require prepayment" was on (busy /
-- holiday periods — see site_content.require_prepayment and routes/bookingPolicy.js).
-- Such a booking is prepaid online and non-refundable on no-show. There is no
-- automated refund anywhere in this system (no adapter in lib/payments/ has a
-- refund call); this
-- flag only drives the guest-facing / staff-facing "non-refundable" copy, so the
-- desk knows not to refund. Always FALSE for OTA/manual and normal direct bookings.
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS non_refundable BOOLEAN NOT NULL DEFAULT FALSE;

-- Physical room number assigned by front-desk staff at check-in (distinct
-- from `room`, which is a room-TYPE string like "Deluxe"). NULL until staff
-- assign it via the staff console. Not a FK to the separate, unrelated
-- rooms/bookings tables above, which belong only to the OTA channel-manager
-- webhook (routes/otaSync.js) — guest_bookings never joins against those.
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS room_number VARCHAR(10);

-- Used by the availability check (payments.js) to count overlapping bookings
-- per room type for a date range.
CREATE INDEX IF NOT EXISTS idx_guest_bookings_room_dates
  ON guest_bookings (room, check_in, check_out);

-- Cancellation metadata (staff-mediated cancel; see routes/guestBookings.js
-- POST /:id/cancel and POST /:id/reopen). cancelled_by_id/name are NULL when
-- the cancellation was auto-detected from an inbound OTA email
-- (lib/otaEmailParser.js via ingestGuestBooking()'s ON CONFLICT path) rather
-- than performed by a signed-in staff member. previous_status lets reopen
-- restore the exact prior state (e.g. a day-use booking that was 'pending'
-- when cancelled reopens back to 'pending', not 'confirmed').
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS cancelled_at        TIMESTAMPTZ;
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS cancelled_by_id     VARCHAR(50);
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS cancelled_by_name   VARCHAR(100);
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS previous_status     VARCHAR(30);

-- Set by the OTA email-forwarding bridge (routes/otaEmail.js) when a
-- forwarded confirmation couldn't be confidently parsed (missing dates
-- and/or guest name) — surfaced in the staff console so a low-confidence
-- import is visibly flagged instead of silently blending in with clean
-- bookings (the raw email is always preserved in `confirmation` regardless).
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS needs_review BOOLEAN NOT NULL DEFAULT FALSE;

-- Staff organization: a quick-access flag and a short private internal note,
-- both editable from the Guest Booking list/detail view (routes/guestBookings.js
-- PATCH /:id). Previously "starred" only existed as a client-side localStorage
-- field that the 6-second guest-bookings poll silently overwrote on every
-- refresh (S.write() fully replaces the table with the server's response) —
-- effectively non-functional. Persisting both server-side is what makes them
-- survive a poll, a reload, or a different staff member's browser.
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS starred      BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS staff_label  VARCHAR(120);

-- Guest's smoking preference for the stay (routes/payments.js POST
-- /reservations). Front desk assigns the physical room accordingly — this
-- is not a separate bookable room type or its own inventory, just a
-- preference carried on the reservation like adults/children.
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS smoking_preference VARCHAR(20) NOT NULL DEFAULT 'non_smoking';

-- Whether the guest requested/selected breakfast for this stay (routes/
-- payments.js POST /reservations) — surfaced in the hotel-notice and
-- guest-confirmation emails and the staff console's booking detail view,
-- to reduce accounting errors around the room+breakfast rate actually
-- charged. Same shape/limitation as smoking_preference: only ever set by
-- the direct-website reservation flow, defaults FALSE (unknown) otherwise.
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS breakfast BOOLEAN NOT NULL DEFAULT FALSE;

-- Set whenever staff resend a confirmation email (routes/guestBookings.js
-- POST /:id/resend-confirmation) — lets the staff console flag the booking
-- as "Amended" (row pill + a dedicated "Resent" filter tab) and show the
-- resend banner in the detail view, without an extra query against
-- email_log just to know whether any resend has ever happened.
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS last_amended_at TIMESTAMPTZ;

-- Individual ages for each of the `children` count (routes/payments.js POST
-- /reservations, direct-website bookings only), so breakfast/extra-guest
-- surcharges can honor the advertised age tiers (free 0-4, ฿100 flat 5-8,
-- treated as an adult 9+ — see lib/rateOverrides.js's computeGuestSurcharge())
-- instead of charging every child the flat adult rate regardless of age.
-- `children` (the count) is untouched and stays the source of truth for
-- capacity checks and OTA/manual bookings that never collect ages — this
-- stays '[]' for those, and computeGuestSurcharge() falls back to its
-- pre-existing flat total-guest calculation whenever it's empty.
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS child_ages JSONB NOT NULL DEFAULT '[]';

-- Free-text special request the guest optionally types at booking time
-- (routes/payments.js POST /reservations and /dayuse-booking — the "Special
-- requests" field: late arrival, high floor, allergies…). Echoed verbatim in
-- the guest confirmation + hotel-notice emails and the staff console booking
-- detail so front desk actually sees it. Direct-website bookings only; stays
-- NULL for OTA/manual imports, which never collect it.
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS special_requests TEXT;

-- Multi-room ("booking group") linkage (routes/payments.js POST
-- /reservations/group, direct-website bookings only). A single guest
-- reservation that holds several rooms is stored as one guest_bookings ROW
-- PER ROOM — each row is priced independently by the same computeTotal() a
-- single-room booking uses, and each keeps its own room_number / payment /
-- cancel state — with all the rows tied together by a shared group_ref.
--   group_ref   the guest-facing confirmation number for the whole booking
--               (each row's own `ref` is group_ref || '-R' || group_index, so
--               the UNIQUE ref constraint still holds and the grouping is
--               visible in the ref itself). NULL for every single-room,
--               OTA and day-use booking — those behave exactly as before.
--   group_index 1-based position of this room within the group (Room 1, 2 …).
--   group_size  original room count in the group; stays fixed even if a room
--               is later cancelled, so "Room 2 of 3" stays accurate.
-- All nullable: existing rows and the untouched single-room path leave them
-- NULL, so no query behaves differently for a non-grouped booking.
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS group_ref   TEXT;
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS group_index INTEGER;
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS group_size  INTEGER;

-- Lets the staff console fetch every room of a group together, and the
-- group confirmation/cancellation emails gather their sibling rows cheaply.
CREATE INDEX IF NOT EXISTS idx_guest_bookings_group_ref
  ON guest_bookings (group_ref);

-- Opt-in physical extra bed / rollaway (routes/payments.js — the booking
-- modal's "Extra bed" toggle, direct-website bookings only). A flat per-night
-- surcharge (surcharges.extraBed) already baked into `total`; this boolean
-- records that the guest requested one so housekeeping sets it up and the
-- confirmation email / staff detail can itemise it. Distinct from the
-- age-tiered extra-bed charge the guest-count math applies for a 3rd+ adult —
-- this is the explicit toggle, offered only when that math bills no bed (e.g.
-- a young child). FALSE for OTA/manual/day-use and every pre-existing row.
ALTER TABLE guest_bookings ADD COLUMN IF NOT EXISTS extra_bed BOOLEAN NOT NULL DEFAULT FALSE;

-- ── Chat messages (guest ↔ front-desk) ──────────────────────────────────────
CREATE TABLE IF NOT EXISTS chat_messages (
  id                  SERIAL       PRIMARY KEY,
  guest_id            VARCHAR(100) NOT NULL,
  guest_name          VARCHAR(100),
  room                VARCHAR(20),
  from_role           VARCHAR(20)  NOT NULL,  -- guest | bot | staff | system
  from_name           VARCHAR(100),
  body                TEXT         NOT NULL,
  lang                VARCHAR(10)  DEFAULT 'en',
  escalated           BOOLEAN      NOT NULL DEFAULT FALSE,
  assigned_staff_id   VARCHAR(50),
  assigned_staff_name VARCHAR(100),
  pinned              BOOLEAN      NOT NULL DEFAULT FALSE,
  created_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- Columns added after the initial schema deploy.
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS assigned_staff_id   VARCHAR(50);
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS assigned_staff_name VARCHAR(100);
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS pinned              BOOLEAN NOT NULL DEFAULT FALSE;

-- Who the front desk is actually talking to (added 2026-07-21). Set ONLY by
-- POST /api/chat/identify, never from a plain message POST — the guest widget
-- used to pass guest_name/room as free text nobody had checked, so every thread
-- read "Guest" with no room. guest_kind 'guest' + guest_verified TRUE means the
-- last name + room number (or booking ref) matched a live guest_bookings row;
-- 'guest' + FALSE is a self-declared stay we couldn't match (OTA / walk-in —
-- those never reach guest_bookings, see HANDLE_OTA_BOOKINGS in
-- routes/guestBookings.js), which staff can vouch for via
-- PATCH /api/chat/:guestId/confirm-guest. 'visitor' is someone just asking.
-- The existing guest_name/room columns carry the last name + room number.
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS guest_kind     VARCHAR(20);  -- guest | visitor
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS guest_verified BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS booking_id     TEXT;
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS booking_ref    TEXT;
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS confirmed_by   VARCHAR(100); -- staff who vouched

-- Optional tag: this message is about ONE specific guest request (added
-- 2026-07-24). A guest arranging a taxi used to file a bare request with
-- nowhere to say where they were going — the front desk saw "Taxi, pending"
-- and had to physically track the guest down to ask. Rather than a second,
-- separate inbox the guest would have to learn, the remark rides in their
-- EXISTING live chat thread (same guest_id — see lib/buildings.js-style
-- denormalisation elsewhere in this file), just tagged with which request
-- it's about, so the Guest Requests board can show the relevant messages
-- inline on that request's card without guessing which chat thread is
-- theirs (see the old chatForGuest() fuzzy name/room match in staff.js,
-- which this sidesteps entirely: request.guest_id === chat_messages.guest_id
-- always, exactly, since both use the same browser-persisted id).
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS request_kind VARCHAR(10); -- service | order
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS request_id   INTEGER;

CREATE INDEX IF NOT EXISTS idx_chat_guest
  ON chat_messages (guest_id, created_at);
CREATE INDEX IF NOT EXISTS idx_chat_request
  ON chat_messages (request_kind, request_id);

-- ── Chat read-state (added 2026-07-24) ──────────────────────────────────────
-- Durable "read up to when" markers, one row per (thread, side). Unread used to
-- be derived purely from "messages since the OTHER side's last reply", so a
-- thread only ever cleared by REPLYING: reading it cleared the badge locally,
-- then the next poll recomputed unread from the server and lit it straight back
-- up (the client's "I read it and it won't go away" report). Opening a thread
-- now stamps a row here, and every unread subquery counts the other side's
-- messages after GREATEST(my last message, my last_read_at) — so reading clears
-- durably, while a genuinely new message still re-lights it.
--   scope: 'chat' for the main guest thread, or 'req:<kind>:<id>' for one
--          request's remark thread.
--   role : 'staff' | 'guest'.
CREATE TABLE IF NOT EXISTS chat_reads (
  guest_id     VARCHAR(100) NOT NULL,
  scope        VARCHAR(60)  NOT NULL,
  role         VARCHAR(20)  NOT NULL,
  last_read_at TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guest_id, scope, role)
);

-- ── In-room dining orders ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS orders (
  id          SERIAL       PRIMARY KEY,
  guest_id    VARCHAR(100) NOT NULL,
  guest_name  VARCHAR(100),
  room_number VARCHAR(20)  NOT NULL,
  items       JSONB        NOT NULL DEFAULT '[]',
  deliver_at  VARCHAR(20)  DEFAULT 'asap',
  notes       TEXT,
  total       NUMERIC(10,2),
  status      VARCHAR(20)  NOT NULL DEFAULT 'pending',
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- CREATE TABLE IF NOT EXISTS never adds columns to a table that already
-- exists, so anything added after the first deploy needs an explicit ALTER
-- (same idiom as chat_messages above). See migrate.js for the one thing this
-- can't express: folding the legacy service_requests.notes into note.
ALTER TABLE orders           ADD COLUMN IF NOT EXISTS guest_verified BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE orders           ADD COLUMN IF NOT EXISTS booking_ref    VARCHAR(100);
ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS guest_verified BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS booking_ref    VARCHAR(100);

-- Where to actually walk. The property spans five buildings, so a room number
-- alone doesn't locate a guest. Snapshotted onto each request/order from the
-- guest's booking at the moment they file it (see lib/buildings.js).
ALTER TABLE orders           ADD COLUMN IF NOT EXISTS building  SMALLINT;
ALTER TABLE orders           ADD COLUMN IF NOT EXISTS room_type VARCHAR(50);
ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS building  SMALLINT;
ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS room_type VARCHAR(50);

-- Worked out once at intake, when the whole confirmation email is still in
-- hand: the room type names it for direct bookings ("Studio B4"), and OTA
-- confirmations carry it on the room-type or unit line.
ALTER TABLE guest_bookings   ADD COLUMN IF NOT EXISTS building  SMALLINT;

-- ── Front-desk request board (added 2026-07-23) ──────────────────────────────
-- The Guest Requests panel is the queue someone has to physically walk, so it
-- carries the same working state a hotel's own board does. All five columns
-- exist identically on BOTH tables — the console merges service_requests and
-- orders into one board (see _pollRequests() in assets/js/staff.js), so a
-- column present on only one of them would render as a hole on half the cards.
--
--   is_test              A request filed while testing the portal. Kept (not
--                        deleted) so it can be un-marked, but excluded from the
--                        board, the nav badge, the chime and notifications —
--                        otherwise every trial tap blinks at the front desk
--                        forever.
--   assigned_staff_id/   Who is walking to the room. Denormalised name, exactly
--   assigned_staff_name  as chat_messages does for thread ownership.
--   staff_note           The front desk's own note ("towels left at door
--                        18:40"). DELIBERATELY separate from `note`, which is
--                        the GUEST's own words — writing staff text there would
--                        destroy what the guest actually asked for.
--   confirmed_by         Staff member who vouched for a guest the automatic
--                        booking lookup couldn't match, mirroring
--                        chat_messages.confirmed_by. Set by PATCH when staff
--                        link a request to a booking they found by hand.
ALTER TABLE orders           ADD COLUMN IF NOT EXISTS is_test             BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE orders           ADD COLUMN IF NOT EXISTS assigned_staff_id   VARCHAR(50);
ALTER TABLE orders           ADD COLUMN IF NOT EXISTS assigned_staff_name VARCHAR(100);
ALTER TABLE orders           ADD COLUMN IF NOT EXISTS staff_note          TEXT;
ALTER TABLE orders           ADD COLUMN IF NOT EXISTS confirmed_by        VARCHAR(100);
ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS is_test             BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS assigned_staff_id   VARCHAR(50);
ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS assigned_staff_name VARCHAR(100);
ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS staff_note          TEXT;
ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS confirmed_by        VARCHAR(100);

CREATE INDEX IF NOT EXISTS idx_orders_guest
  ON orders (guest_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_orders_updated_at ON orders;
CREATE TRIGGER trg_orders_updated_at
  BEFORE UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── Site content (CMS — one row per property) ────────────────────────────────
CREATE TABLE IF NOT EXISTS site_content (
  id         INTEGER      PRIMARY KEY DEFAULT 1,
  overrides  JSONB        NOT NULL DEFAULT '{}',
  images     JSONB        NOT NULL DEFAULT '{}',
  theme      JSONB        NOT NULL DEFAULT '{}',
  hidden     TEXT[]       NOT NULL DEFAULT '{}',
  edit_log   JSONB        NOT NULL DEFAULT '[]',
  updated_at TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

INSERT INTO site_content (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- Site-wide maintenance mode: when TRUE, guest pages (index.html, booking.html)
-- redirect to maintenance.html. Toggled from the admin-only panel in staff.html.
ALTER TABLE site_content ADD COLUMN IF NOT EXISTS maintenance_mode BOOLEAN NOT NULL DEFAULT FALSE;

-- "Require prepayment" (busy / holiday periods): when TRUE, the booking flow
-- drops the pay-at-check-in option — every new direct booking must pay online
-- (card/PromptPay) and is stamped non_refundable. Toggled by admins from the
-- same maintenance panel (routes/bookingPolicy.js). It only has teeth while
-- online payment is actually live (a gateway's keys are set): GET /payments/config
-- reports prepayRequired = require_prepayment AND payments.isConfigured(), so if
-- no gateway is configured the switch is inert and no guest is ever blocked.
ALTER TABLE site_content ADD COLUMN IF NOT EXISTS require_prepayment BOOLEAN NOT NULL DEFAULT FALSE;

-- Admin-editable room-rate overrides (room-only/breakfast prices per room +
-- variant), saved from the Site Editor's Rates tab. Shape:
--   { [roomName]: { [variantLabel]: { room: number, bf: number } } }
-- Sparse — a room/variant with no override simply doesn't appear. Only ever
-- overrides numbers for room/variant keys that already exist in
-- backend/lib/roomRates.js — never injects new room/variant keys, and never
-- touches maxGuests or inventory. See backend/lib/rateOverrides.js and
-- backend/routes/rates.js for the validation/merge rules.
ALTER TABLE site_content ADD COLUMN IF NOT EXISTS rates JSONB NOT NULL DEFAULT '{}';

-- Admin-editable flat surcharges (THB/night), applied on top of a room's
-- rate based on guest count beyond the base 2 a variant's room/bf rate
-- already covers: `extraBed` for a 3rd guest's rollaway bed (only charged
-- for rooms with extraBedAvailable), `extraBreakfastGuest` for each extra
-- guest's breakfast when breakfast is selected. Defaults mirror
-- backend/lib/roomRates.js's DEFAULT_SURCHARGES. See
-- backend/lib/rateOverrides.js's getEffectiveSurcharges()/computeGuestSurcharge().
ALTER TABLE site_content ADD COLUMN IF NOT EXISTS surcharges JSONB NOT NULL DEFAULT '{"extraBed":500,"extraBreakfastGuest":190}';

-- Admin-editable Day Use (3-hour short-stay) flat prices, saved from the
-- Site Editor's Rates tab. Shape: { [roomName]: number } — flat, like
-- `surcharges` above, not per-variant like `rates` (Day Use has no
-- room/breakfast split). Only ever overrides room keys that already exist
-- in backend/lib/roomRates.js's DAYUSE map. See backend/lib/rateOverrides.js's
-- getEffectiveDayUseRates()/getEffectiveDayUsePrice().
ALTER TABLE site_content ADD COLUMN IF NOT EXISTS day_use_rates JSONB NOT NULL DEFAULT '{}';

/* Admin-editable ONLINE PAYMENT FEE schedule (Site Editor "Rates" tab) — the
   acquirer's percentage, plus VAT on that percentage, which is added to a
   guest's bill so the hotel receives the room rate in full.

   Shape (sparse — anything absent falls back to the static default in
   backend/lib/paymentFees.js):
     { "enabled": true,
       "vatRate": 0.07,
       "rates": { "card": 0.0365, "promptpay": 0.0265 } }

   Rates are stored as PROPORTIONS, not percentages: 0.0365, never 3.65. The
   Site Editor shows percentages and converts on the way in and out, because
   a 3.65 stored here would try to take 365% of every booking. Values outside
   a sane band are rejected on write (routes/rates.js) and again on read
   (lib/paymentFees.js), falling back per-field to the default.

   `enabled: false` switches the whole pass-through off — guests are charged
   the room rate and the hotel absorbs the fee again, exactly as it did before
   this existed. It is a column rather than an environment variable precisely
   so it can be reversed from a phone, without a deploy. */
ALTER TABLE site_content ADD COLUMN IF NOT EXISTS payment_fees JSONB NOT NULL DEFAULT '{}';

-- Admin-editable per-room-type availability (Site Editor). Sparse list of
-- room names currently delisted/unbookable — absence means available (the
-- default for all 13 catalog room types except Deluxe, which ships hidden
-- until staff turn it on). Mirrors `hidden`'s TEXT[] shape (whole-section
-- visibility) but is a distinct concept/column since room names and section
-- ids are different namespaces. Only ever contains keys that exist in
-- backend/lib/roomRates.js's ROOMS. See backend/routes/availability.js.
ALTER TABLE site_content ADD COLUMN IF NOT EXISTS unavailable_rooms TEXT[] NOT NULL DEFAULT '{"Deluxe"}';

-- Admin-editable per-building day-use availability (Site Editor). Sparse list
-- of day-use building keys currently disabled/unbookable — absence means
-- available (every building ships on). Mirrors `unavailable_rooms` above but
-- for the day-use (B1–B5) buildings; day-use is priced/hidden per building,
-- not per room type. Only ever contains keys that exist in
-- backend/lib/roomRates.js's DAYUSE map. See backend/routes/availability.js.
ALTER TABLE site_content ADD COLUMN IF NOT EXISTS unavailable_dayuse TEXT[] NOT NULL DEFAULT '{}';

-- Admin-editable per-room-type room COUNT (Site Editor "How many rooms"), i.e.
-- how many physical rooms of each type the overbooking guard may sell for any
-- one night. Shape: { [roomName]: integer }. Sparse — a room with no override
-- falls back to backend/lib/roomRates.js's ROOM_INVENTORY. Only ever contains
-- keys that exist in that file's ROOMS.
--
-- Room keys sharing one physical pool (Studio/Prestige/Premium Single+Twin —
-- a bed-configuration choice, not a different room) are always written as a
-- matched set by routes/availability.js, so a pool can never end up with two
-- different counts depending on which label a guest happens to book. See
-- backend/lib/rateOverrides.js's getEffectiveInventoryMap() for the read-time
-- merge + re-validation.
ALTER TABLE site_content ADD COLUMN IF NOT EXISTS room_inventory JSONB NOT NULL DEFAULT '{}';

-- Admin-editable Live Chat settings (Site Editor "Live Chat" tab), saved from
-- backend/routes/chatConfig.js. Holds the hotel's own wording for the chat
-- assistant, so the front desk can change what the bot says without a code
-- change, and it reaches every guest device (unlike the text-override CMS,
-- which is browser-local). Shape (all fields sparse — a missing value falls
-- back to the shipped default in assets/js/chat.js):
--   { "system": { <msgKey>: { <lang>: string } },
--     "topics": [ { id, builtin, enabled, quick,
--                   keywords: [string],
--                   label:  { <lang>: string },     -- quick-reply button text
--                   answer: { <lang>: string } } ] }
-- <lang> is one of th/en/ja/zh-Hans/zh-Hant. Answers/labels are pre-translated
-- into all five languages by the admin's browser (keyless Google endpoint, see
-- assets/js/translate.js) at save time, so the guest widget never translates on
-- the fly. Only ever read by the public GET and written by the admin PUT — it
-- can never inject markup (rendered as textContent) or affect pricing/auth.
ALTER TABLE site_content ADD COLUMN IF NOT EXISTS chat_config JSONB NOT NULL DEFAULT '{}';

-- Admin-editable photo-set overrides (Site Editor "Photos" tab). Shape:
--   { [setId]: [ { src: string, video: boolean }, … ] }
-- where setId is one of assets/js/media.js's DEFAULT_SETS ids ("room:Studio B4",
-- "coffee", "hero", …) and the array is that set's FULL ordered item list,
-- replacing the shipped default. Sparse: a set the admin never touched simply
-- isn't a key here, and the site uses media.js's built-in order.
--
-- This column exists because reordering photos used to be browser-local only:
-- the editor wrote content.media to the admin's own localStorage and nothing
-- ever PUT it, so the new cover/order was visible on exactly one machine and no
-- guest ever saw it — which reads, from the admin's chair, as "the reorder
-- button does nothing". Written by routes/content.js's PUT, read by every guest
-- page through assets/js/content-sync.js.
ALTER TABLE site_content ADD COLUMN IF NOT EXISTS media JSONB NOT NULL DEFAULT '{}';

-- Admin-posted announcements (the dismissible banner across the top of the
-- public site). Shape: [ { id, text, active, createdAt }, … ]. Same story as
-- `media` above — the Site Editor used to keep these in the admin's own
-- localStorage, so an announcement reached nobody.
ALTER TABLE site_content ADD COLUMN IF NOT EXISTS announcements JSONB NOT NULL DEFAULT '[]';

-- ── Staff session tracking (sliding sessions, concurrency cap, audit log) ────
-- One row per staff device/browser login. `jti` is embedded in that login's
-- access token so middleware/auth.js can revoke a single session without
-- invalidating every other token signed with the same server secret.
-- `created_at` never changes for a session's lifetime — it anchors the
-- 7-day absolute cap (`absolute_expires_at`) that survives across every
-- silent /api/auth/refresh. See backend/lib/sessionCache.js for the
-- in-memory revoked/banned caches this table hydrates at boot.
CREATE TABLE IF NOT EXISTS staff_sessions (
  jti                 VARCHAR(40)  PRIMARY KEY,
  employee_id         VARCHAR(50)  NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  ip                  VARCHAR(64)  NOT NULL,
  user_agent          TEXT,
  device_summary      VARCHAR(160),
  city                VARCHAR(100),
  country             VARCHAR(100),
  country_code        VARCHAR(5),
  created_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  last_seen_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  expires_at          TIMESTAMPTZ  NOT NULL,
  absolute_expires_at TIMESTAMPTZ  NOT NULL,
  revoked_at          TIMESTAMPTZ,
  revoked_reason      VARCHAR(40),
  revoked_by_id       VARCHAR(50)  REFERENCES employees(id)
);

-- Concurrency-cap count (routes/auth.js login) and the Account Logs listing
-- both filter on "this employee's still-active sessions."
CREATE INDEX IF NOT EXISTS idx_staff_sessions_employee_active
  ON staff_sessions (employee_id, created_at) WHERE revoked_at IS NULL;

-- IP-ban cascade revoke and the Account Logs table's IP column both query by ip.
CREATE INDEX IF NOT EXISTS idx_staff_sessions_ip ON staff_sessions (ip);

-- ── Banned IPs (staff console login/session abuse) ───────────────────────────
-- Scoped to the staff console only (see backend/lib/sessionCache.js's
-- blockBannedIp middleware, mounted only on /api/auth and /api/sessions) —
-- deliberately does not touch guest-facing routes, so a shared/NAT'd IP
-- banned for a bad staff login attempt never blocks a real guest booking.
CREATE TABLE IF NOT EXISTS banned_ips (
  ip           VARCHAR(64)  PRIMARY KEY,
  banned_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  banned_by_id VARCHAR(50)  REFERENCES employees(id),
  reason       TEXT
);

-- ── Sent-email log (guest-facing emails only) ────────────────────────────────
-- Every guest confirmation, resend, cancellation notice, and day-use request
-- email actually handed to Resend gets one row here (see backend/mailer.js's
-- sendEmail(msg, meta) — logging only happens when the caller passes `meta`,
-- which the guest-facing call sites do; internal hotel-notice emails don't,
-- since this log exists so staff can see what a GUEST was told, not the
-- hotel's own inbox traffic). Logged regardless of outcome (sent/failed/
-- skipped) so a silently-failed send is visible in the Staff Console instead
-- of only ever reaching a server log line. booking_ref is denormalised
-- alongside booking_id so the row still reads sensibly if the booking is
-- ever deleted (ON DELETE SET NULL, not CASCADE — the email really was sent;
-- deleting the booking shouldn't erase that it happened).
CREATE TABLE IF NOT EXISTS email_log (
  id           SERIAL       PRIMARY KEY,
  booking_id   TEXT         REFERENCES guest_bookings(id) ON DELETE SET NULL,
  booking_ref  VARCHAR(50),
  to_address   VARCHAR(150) NOT NULL,
  subject      VARCHAR(255) NOT NULL,
  body         TEXT,
  kind         VARCHAR(30)  NOT NULL,
  status       VARCHAR(10)  NOT NULL,
  error        TEXT,
  sent_by_id   VARCHAR(50)  REFERENCES employees(id),
  sent_by_name VARCHAR(100),
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_log_booking ON email_log (booking_id, created_at DESC);

/* ============================================================
   Payment attempts — every time a guest tried to pay, including the
   times it did not work.

   A DECLINED CHARGE LEAVES NO BOOKING ROW. routes/payments.js charges
   before it inserts, precisely so a card that fails writes nothing to roll
   back — which is correct, and which also means that until this table
   existed there was nowhere on this server recording that a real guest,
   with a real name and a real email, tried to give the hotel money and was
   turned away by their bank. The only trace was in the acquirer's own
   dashboard, as a percentage.

   That is a lost booking somebody could phone back. It is also the answer
   to "why does the dashboard say 100% rejected by issuer" — a question
   that, on 2026-08-28, turned out to be a test card number used against
   live keys, and which took a login to the gateway to answer.

   One row per attempt, successful or not. Never joined to for anything a
   guest sees; read by the staff Payments ledger and the hotel's daily
   report.
   ============================================================ */
CREATE TABLE IF NOT EXISTS payment_attempts (
  id SERIAL PRIMARY KEY
);

/* Every column after the primary key is added by ALTER, not inside the
   CREATE above. CREATE TABLE IF NOT EXISTS is a no-op on a table that
   already exists, so anything added to its column list later would never
   reach a live database — silently, with the code around it assuming the
   column is there. Adding them this way means the next column added to
   this table is correct by construction. */
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS charge_id       VARCHAR(100);
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS provider        VARCHAR(20);
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS method          VARCHAR(20);
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS outcome         VARCHAR(20);
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS booking_ref     VARCHAR(50);
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS group_ref       TEXT;
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS booking_id      TEXT REFERENCES guest_bookings(id) ON DELETE SET NULL;
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS guest_name      VARCHAR(100);
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS guest_email     VARCHAR(150);
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS guest_phone     VARCHAR(50);
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS room            VARCHAR(120);
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS check_in        DATE;
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS check_out       DATE;
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS amount          NUMERIC(10,2);
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS currency        VARCHAR(10);
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS failure_code    VARCHAR(50);
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS failure_message TEXT;
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS card_brand      VARCHAR(30);
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS card_last4      VARCHAR(4);
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS card_bank       VARCHAR(120);
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS card_country    VARCHAR(2);
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS livemode        BOOLEAN;
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS detail          JSONB;
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_payment_attempts_created ON payment_attempts (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_attempts_charge  ON payment_attempts (charge_id);

/* One row per day the hotel's payments report was sent, so a schedule that
   fires four times a day sends it once. Claimed by an INSERT ... ON CONFLICT
   DO NOTHING before any work is done, so two overlapping runs cannot both
   win — Postgres arbitrates, not application-level locking (the same shape
   the payment reconciler uses to make a webhook and a sweep safe together). */
CREATE TABLE IF NOT EXISTS payment_report_log (
  report_date DATE PRIMARY KEY
);
ALTER TABLE payment_report_log ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE payment_report_log ADD COLUMN IF NOT EXISTS summary    JSONB;

-- Public website announcements (2026-12-23): text per language + photos + the
-- dates it shows. Its own tables rather than the site_content.announcements
-- column: that row is admin-only, full-replace, and read on every page load,
-- while any staff member posts these and photos are served one by one with a
-- long browser cache. Deleting is soft (deleted_at) so a seeded notice that
-- staff removed is not re-created on the next boot.
CREATE TABLE IF NOT EXISTS site_announcements (
  id              TEXT PRIMARY KEY,
  content         JSONB NOT NULL DEFAULT '{}',
  image_ids       TEXT[] NOT NULL DEFAULT '{}',
  starts_on       DATE,
  ends_on         DATE,
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  popup           BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_name TEXT,
  updated_by_name TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at      TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS announcement_images (
  id         TEXT PRIMARY KEY,
  mime       TEXT NOT NULL,
  data       BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
