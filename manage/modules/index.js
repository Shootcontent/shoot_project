/**
 * Module registry.
 *
 * Each module declares:
 *   id       route fragment (#id)
 *   title    heading and nav label
 *   short    nav label on mobile, where space is tight
 *   blurb    one line under the heading
 *   group    rail grouping
 *   icon     from ICON in ui.js
 *   minRole  casual | staff | manager | owner — the shell gates on this
 *   pinned   show in the mobile bottom bar
 *   built    false renders an honest placeholder
 *   render(el) → optional cleanup function
 */
import { ICON, stub } from '../ui.js';
import { renderTeam } from './team.js';
import { renderPipeline } from './pipeline.js';
import { renderDashboard } from './dashboard.js';
import { renderCalendar } from './calendar.js';
import { renderBookings } from './bookings.js';
import { renderDirectory } from './directory.js';
import { renderPackages } from './packages.js';
import { renderMembers } from './members.js';
import { renderReports } from './reports.js';
import { renderAccess } from './access.js';
import { renderStudio } from './studio.js';
import { renderSettings } from './settings.js';
import { renderNews } from './news.js';
import { renderEnquiries } from './enquiries.js';
import { renderSpecials } from './specials.js';

export const MODULES = [
  // ── RUNNING THE DAY ──────────────────────────────────────────────────
  {
    id:'dashboard', title:'Dashboard', short:'Home', group:'Running the day',
    blurb:'Where the business is, right now', icon:ICON.chart,
    minRole:'manager', pinned:true, built:true,
    render: renderDashboard,
  },
  {
    id:'calendar', title:'Booking Calendar', short:'Calendar', group:'Running the day',
    blurb:'Who is in which studio, when', icon:ICON.cal,
    minRole:'manager', pinned:true, built:true,
    render: renderCalendar,
  },
  {
    id:'bookings', title:'Booking Portal', short:'Book', group:'Running the day',
    blurb:'Take and manage bookings', icon:ICON.book,
    minRole:'manager', pinned:false, built:true,
    render: renderBookings,
  },

  {
    id:'studio', title:'Book a Studio', short:'Studio', group:'Running the day',
    blurb:'Book a studio for a client or your own work', icon:ICON.book,
    minRole:'casual', pinned:false, built:true,
    render: renderStudio,
  },

  // ── GROWING IT ───────────────────────────────────────────────────────
  {
    id:'pipeline', title:'Pipeline', short:'Leads', group:'Growing it',
    blurb:'110 researched leads and what happens next', icon:ICON.funnel,
    minRole:'manager', pinned:true, built:true,
    render: renderPipeline,
  },
  {
    id:'directory', title:'Directory', short:'Contacts', group:'Growing it',
    blurb:'Clients, suppliers and crew in one place', icon:ICON.people,
    minRole:'staff', pinned:false, built:true,
    render: renderDirectory,
  },
  {
    id:'packages', title:'Packages & Prices', short:'Prices', group:'Growing it',
    blurb:'The published menu, and what it earns', icon:ICON.tag,
    minRole:'manager', pinned:false, built:true,
    render: renderPackages,
  },

  // ── THE BUSINESS ─────────────────────────────────────────────────────
  {
    id:'members', title:'Members & Club', short:'Club', group:'The business',
    blurb:'SHOOT. Club membership', icon:ICON.card,
    minRole:'manager', pinned:false, built:true,
    render: renderMembers,
  },
  {
    id:'reports', title:'Reports', short:'Reports', group:'The business',
    blurb:'The numbers, over time', icon:ICON.file,
    minRole:'owner', pinned:false, built:true,
    render: renderReports,
  },

  // ── PEOPLE ───────────────────────────────────────────────────────────
  {
    id:'team', title:'Team', short:'Team', group:'People',
    blurb:'Your day, your leave, the team', icon:ICON.clock,
    minRole:'casual', pinned:true, built:true,
    render: renderTeam,
  },
  {
    id:'access', title:'Access', short:'Access', group:'People',
    blurb:'Who exists, what they can open, and their sign-in', icon:ICON.people,
    minRole:'owner', pinned:false, built:true,
    render: renderAccess,
  },

  // ── RUNNING THE DAY (continued) ─────────────────────────────────────
  {
    id:'enquiries', title:'Enquiries', short:'Enquiries', group:'Running the day',
    blurb:'Who wrote, who replied, how fast', icon:ICON.funnel,
    minRole:'manager', pinned:false, built:true,
    render: renderEnquiries,
  },

  // ── THE CLUB ───────────────────────────────────────────────────────
  {
    id:'news', title:'Studio News', short:'News', group:'The club',
    blurb:'From the studio \u2014 what members read', icon:ICON.file,
    minRole:'manager', pinned:false, built:true,
    render: renderNews,
  },
  {
    id:'specials', title:'Specials', short:'Specials', group:'The club',
    blurb:'Monthly member offers and redemptions', icon:ICON.tag,
    minRole:'manager', pinned:false, built:true,
    render: renderSpecials,
  },

  // ── SETTINGS ──────────────────────────────────────────────────────────
  {
    id:'settings', title:'Settings', short:'Settings', group:'Settings',
    blurb:'Face ID, sign out, device preferences', icon:ICON.gear,
    minRole:'casual', pinned:false, built:true,
    render: renderSettings,
  },
];
