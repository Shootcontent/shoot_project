/**
 * Module registry.
 *
 * Each module declares:
 *   id       route fragment (#id)
 *   title    heading and nav label
 *   short    nav label on mobile, where space is tight
 *   blurb    one line under the heading
 *   group    rail grouping
 *   icon     from ICON in app.js
 *   minRole  casual | staff | manager | owner — the shell gates on this
 *   pinned   show in the mobile bottom bar
 *   built    false renders an honest placeholder
 *   render(el) → optional cleanup function
 */
import { ICON, stub } from '../ui.js';
import { renderTeam } from './team.js';

export const MODULES = [
  // ── RUNNING THE DAY ──────────────────────────────────────────────────
  {
    id:'dashboard', title:'Dashboard', short:'Home', group:'Running the day',
    blurb:'Where the business is, right now', icon:ICON.chart,
    minRole:'manager', pinned:true, built:false,
    render: el => { el.innerHTML = stub({
      title:'Dashboard',
      does:[
        'Yoco takings live, refreshed through the day',
        'Today, yesterday, this week, this month and last month side by side',
        'Bookings, revenue and average booking value for each period',
        'Confirmed / pending payment / cancelled counts',
        'Off-peak fill: how many Mon–Thu 08:00–13:00 slots went, the number the Early Call and Student Rate exist to move',
        'Recent bookings, newest first',
      ],
      needs:'a server-to-server read of the booking data in Redis, plus Yoco API credentials. Aiden’s existing /api/admin/dashboard already computes most of these figures — the fastest path is to call it rather than recompute.',
    }); },
  },
  {
    id:'calendar', title:'Booking Calendar', short:'Calendar', group:'Running the day',
    blurb:'Who is in which studio, when', icon:ICON.cal,
    minRole:'manager', pinned:true, built:false,
    render: el => { el.innerHTML = stub({
      title:'Booking Calendar',
      does:[
        'Month, week and day views across The Curve, Studio One and The Pool',
        'Blocked slots alongside real bookings',
        'Tap a booking for client, times, status and payment',
        'Cancel or move a booking without leaving the view',
        'Visible gaps, so empty Mon–Thu mornings are obvious at a glance',
      ],
      needs:'the same booking read as the dashboard. The existing admin calendar already does this well — this is a port to the new shell, not a rebuild from nothing.',
    }); },
  },
  {
    id:'bookings', title:'Booking Portal', short:'Book', group:'Running the day',
    blurb:'Take and manage bookings', icon:ICON.book,
    minRole:'manager', pinned:false, built:false,
    render: el => { el.innerHTML = stub({
      title:'Booking Portal',
      does:[
        'Create a booking by hand, with the live price calculation',
        'Apply a package, a coupon or a SHOOT. Club member discount',
        'Take payment or mark it pending',
        'Edit, move and cancel; every change written to the audit log',
        'Slot blocking for maintenance and private use',
      ],
      needs:'write access to the booking store. Price logic must stay identical to the public site’s — two implementations will drift, so this should call the same endpoint rather than re-implement calcTotal().',
    }); },
  },

  // ── GROWING IT ───────────────────────────────────────────────────────
  {
    id:'pipeline', title:'Pipeline', short:'Leads', group:'Growing it',
    blurb:'110 researched leads and what happens next', icon:ICON.funnel,
    minRole:'manager', pinned:true, built:false,
    render: el => { el.innerHTML = stub({
      title:'Pipeline',
      does:[
        'All 110 researched prospects by stage, segment and owner',
        'Elad and Divine each see their own list first',
        'Log a call, visit, email or WhatsApp against a prospect',
        'Overdue follow-ups surfaced, on the day-0 / 3 / 7 / 14 / 30 cadence',
        'Which SHOOT. package to lead with, per prospect',
        'The Monday report, generated rather than written',
      ],
      status:'Data ready, screen not built',
      needs:'the shoot_prospects and shoot_activities tables. Schema and all 110 rows are written and validated — they just need running against the database.',
    }); },
  },
  {
    id:'directory', title:'Directory', short:'Contacts', group:'Growing it',
    blurb:'Clients, suppliers and crew in one place', icon:ICON.people,
    minRole:'staff', pinned:false, built:false,
    render: el => { el.innerHTML = stub({
      title:'Directory',
      does:[
        'Past and current clients, with their booking history',
        'Suppliers — print, equipment hire, maintenance, cleaning',
        'Freelance crew: photographers, assistants, HMUA, stylists',
        'Tap to call, WhatsApp or email straight from the phone',
        'Who last dealt with them and when',
      ],
      needs:'a decision on where client records live. Booking clients are in Redis, leads are in shoot_prospects, and suppliers exist nowhere yet — the directory is the thing that makes the overlap obvious.',
    }); },
  },
  {
    id:'packages', title:'Packages & Prices', short:'Prices', group:'Growing it',
    blurb:'The published menu, and what it earns', icon:ICON.tag,
    minRole:'manager', pinned:false, built:false,
    render: el => { el.innerHTML = stub({
      title:'Packages & Prices',
      does:[
        'Every package and standard rate, in one editable place',
        'Quoting rules in front of whoever is quoting: Club never stacks with a package, surcharge always stacks on top, student card checked on arrival',
        'Which packages actually sell, and which never move',
        'Change a price here and have the website follow, rather than editing HTML',
      ],
      needs:'prices currently live in three places — STUDIO_PRICES in the booking API, the same numbers again in index.html, and the new packages section. Until there is one source of truth they will drift. This screen should become that source.',
    }); },
  },

  // ── THE BUSINESS ─────────────────────────────────────────────────────
  {
    id:'members', title:'Members & Club', short:'Club', group:'The business',
    blurb:'SHOOT. Club membership', icon:ICON.card,
    minRole:'manager', pinned:false, built:false,
    render: el => { el.innerHTML = stub({
      title:'Members & Club',
      does:[
        'Every member, their code, tier and expiry',
        'Founding Member numbers against the target',
        'Savings used against the R2,500 annual cap, per member',
        'Renewals coming up, and lapsed members worth a message',
        'Issue, extend or cancel a membership',
      ],
      needs:'nothing structural — the members table already exists in this database with the savings cap and founding tier. This is the quickest of the eight to build.',
    }); },
  },
  {
    id:'reports', title:'Reports', short:'Reports', group:'The business',
    blurb:'The numbers, over time', icon:ICON.file,
    minRole:'owner', pinned:false, built:false,
    render: el => { el.innerHTML = stub({
      title:'Reports',
      does:[
        'Revenue by studio, by month, against last year',
        'Utilisation per studio per hour — which hours actually earn',
        'Package performance, and what the discounts cost',
        'Club membership value: what members saved against what they paid',
        'Pipeline conversion, lead to booking',
        'Export to spreadsheet for the accountant',
      ],
      needs:'booking history in SQL. This is the one screen that genuinely argues for migrating bookings out of Redis — Redis cannot answer “revenue by studio by month” without reading every record.',
    }); },
  },

  // ── PEOPLE ───────────────────────────────────────────────────────────
  {
    id:'team', title:'Team', short:'Team', group:'People',
    blurb:'Your day, your leave, the team', icon:ICON.clock,
    minRole:'casual', pinned:true, built:true,
    render: renderTeam,
  },
];
