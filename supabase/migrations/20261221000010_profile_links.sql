-- Direct links from "who did it" columns to profiles, so the API can embed people's names.
-- (auth.users is not exposed; profiles.id = auth.users.id.)
alter table public.activity_events add constraint activity_actor_profile foreign key (actor_id) references public.profiles(id);
alter table public.count_sessions  add constraint count_started_profile foreign key (started_by) references public.profiles(id);
alter table public.count_sessions  add constraint count_submitted_profile foreign key (submitted_by) references public.profiles(id);
alter table public.count_lines     add constraint count_line_profile foreign key (counted_by) references public.profiles(id);
alter table public.incidents       add constraint incident_reporter_profile foreign key (reported_by) references public.profiles(id);
alter table public.incidents       add constraint incident_decider_profile foreign key (decided_by) references public.profiles(id);
alter table public.stock_movements add constraint movement_actor_profile foreign key (actor_id) references public.profiles(id);
alter table public.receipts        add constraint receipt_creator_profile foreign key (created_by) references public.profiles(id);
alter table public.receipts        add constraint receipt_poster_profile foreign key (posted_by) references public.profiles(id);
alter table public.documents       add constraint document_uploader_profile foreign key (uploaded_by) references public.profiles(id);
alter table public.memberships     add constraint membership_profile foreign key (user_id) references public.profiles(id);
