-- Tenant-scoped service catalog, appointments and outbox (0001).
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;

CREATE TABLE public.dealerships (
  id uuid NOT NULL,
  name text NOT NULL,
  timezone text NOT NULL,
  weekly_opening_hours jsonb NOT NULL,
  CONSTRAINT dealerships_pkey PRIMARY KEY (id),
  CONSTRAINT dealerships_name_ck CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  CONSTRAINT dealerships_timezone_ck CHECK (length(btrim(timezone)) BETWEEN 1 AND 100),
  CONSTRAINT dealerships_hours_shape_ck CHECK ((
    jsonb_typeof(weekly_opening_hours)='object'
    AND (weekly_opening_hours - ARRAY['mon','tue','wed','thu','fri','sat','sun']::text[]) = '{}'::jsonb
    AND jsonb_typeof(weekly_opening_hours->'mon')='array' AND jsonb_typeof(weekly_opening_hours->'tue')='array'
    AND jsonb_typeof(weekly_opening_hours->'wed')='array' AND jsonb_typeof(weekly_opening_hours->'thu')='array'
    AND jsonb_typeof(weekly_opening_hours->'fri')='array' AND jsonb_typeof(weekly_opening_hours->'sat')='array'
    AND jsonb_typeof(weekly_opening_hours->'sun')='array') IS TRUE)
);

CREATE TABLE public.bays (
  id uuid NOT NULL,
  dealership_id uuid NOT NULL,
  label text NOT NULL,
  CONSTRAINT bays_pkey PRIMARY KEY (id),
  CONSTRAINT bays_tenant_id_uq UNIQUE (dealership_id,id),
  CONSTRAINT bays_label_ck CHECK (length(btrim(label)) BETWEEN 1 AND 40),
  CONSTRAINT bays_tenant_label_uq UNIQUE (dealership_id,label),
  CONSTRAINT bays_dealership_fk FOREIGN KEY (dealership_id) REFERENCES public.dealerships(id) MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT NOT DEFERRABLE
);

CREATE TABLE public.technicians (
  id uuid NOT NULL,
  dealership_id uuid NOT NULL,
  label text NOT NULL,
  CONSTRAINT technicians_pkey PRIMARY KEY (id),
  CONSTRAINT technicians_tenant_id_uq UNIQUE (dealership_id,id),
  CONSTRAINT technicians_label_ck CHECK (length(btrim(label)) BETWEEN 1 AND 80),
  CONSTRAINT technicians_tenant_label_uq UNIQUE (dealership_id,label),
  CONSTRAINT technicians_dealership_fk FOREIGN KEY (dealership_id) REFERENCES public.dealerships(id) MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT NOT DEFERRABLE
);

CREATE TABLE public.service_types (
  id uuid NOT NULL,
  dealership_id uuid NOT NULL,
  name text NOT NULL,
  minutes integer NOT NULL,
  CONSTRAINT service_types_pkey PRIMARY KEY (id),
  CONSTRAINT service_types_tenant_id_uq UNIQUE (dealership_id,id),
  CONSTRAINT service_types_name_ck CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  CONSTRAINT service_types_minutes_ck CHECK (minutes BETWEEN 1 AND 1440),
  CONSTRAINT service_types_duration_uq UNIQUE (dealership_id,id,minutes),
  CONSTRAINT service_types_dealership_fk FOREIGN KEY (dealership_id) REFERENCES public.dealerships(id) MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT NOT DEFERRABLE
);

CREATE TABLE public.technician_skills (
  dealership_id uuid NOT NULL,
  technician_id uuid NOT NULL,
  service_type_id uuid NOT NULL,
  CONSTRAINT technician_skills_pkey PRIMARY KEY (dealership_id,technician_id,service_type_id),
  CONSTRAINT skills_dealership_fk FOREIGN KEY (dealership_id) REFERENCES public.dealerships(id) MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT NOT DEFERRABLE,
  CONSTRAINT skills_technician_fk FOREIGN KEY (dealership_id,technician_id) REFERENCES public.technicians(dealership_id,id) MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT NOT DEFERRABLE,
  CONSTRAINT skills_service_fk FOREIGN KEY (dealership_id,service_type_id) REFERENCES public.service_types(dealership_id,id) MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT NOT DEFERRABLE
);
CREATE INDEX skills_service_idx ON public.technician_skills (dealership_id,service_type_id,technician_id);

CREATE TABLE public.customers (
  id uuid NOT NULL,
  dealership_id uuid NOT NULL,
  reference text NOT NULL,
  CONSTRAINT customers_pkey PRIMARY KEY (id),
  CONSTRAINT customers_tenant_id_uq UNIQUE (dealership_id,id),
  CONSTRAINT customers_reference_ck CHECK (length(btrim(reference)) BETWEEN 1 AND 80),
  CONSTRAINT customers_tenant_reference_uq UNIQUE (dealership_id,reference),
  CONSTRAINT customers_dealership_fk FOREIGN KEY (dealership_id) REFERENCES public.dealerships(id) MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT NOT DEFERRABLE
);

CREATE TABLE public.vehicles (
  id uuid NOT NULL,
  dealership_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  reference text NOT NULL,
  CONSTRAINT vehicles_pkey PRIMARY KEY (id),
  CONSTRAINT vehicles_tenant_id_uq UNIQUE (dealership_id,id),
  CONSTRAINT vehicles_reference_ck CHECK (length(btrim(reference)) BETWEEN 1 AND 80),
  CONSTRAINT vehicles_tenant_reference_uq UNIQUE (dealership_id,reference),
  CONSTRAINT vehicles_owner_uq UNIQUE (dealership_id,id,customer_id),
  CONSTRAINT vehicles_dealership_fk FOREIGN KEY (dealership_id) REFERENCES public.dealerships(id) MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT NOT DEFERRABLE,
  CONSTRAINT vehicles_customer_fk FOREIGN KEY (dealership_id,customer_id) REFERENCES public.customers(dealership_id,id) MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT NOT DEFERRABLE
);
CREATE INDEX vehicles_customer_idx ON public.vehicles (dealership_id,customer_id);

CREATE TABLE public.appointments (
  id uuid NOT NULL,
  dealership_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  vehicle_id uuid NOT NULL,
  service_type_id uuid NOT NULL,
  technician_id uuid NOT NULL,
  bay_id uuid NOT NULL,
  duration_minutes integer NOT NULL,
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  during tstzrange GENERATED ALWAYS AS (tstzrange(start_at, end_at, '[)')) STORED NOT NULL,
  status text NOT NULL DEFAULT 'confirmed',
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  cancelled_at timestamptz NULL,
  CONSTRAINT appointments_pkey PRIMARY KEY (id),
  CONSTRAINT appointments_tenant_id_uq UNIQUE (dealership_id,id),
  CONSTRAINT appt_finite_ck CHECK (isfinite(start_at) AND isfinite(end_at) AND isfinite(created_at) AND (cancelled_at IS NULL OR isfinite(cancelled_at))),
  CONSTRAINT appt_duration_positive_ck CHECK (duration_minutes > 0),
  CONSTRAINT appt_interval_positive_ck CHECK (end_at > start_at),
  CONSTRAINT appt_duration_exact_ck CHECK (end_at = start_at + duration_minutes * interval '1 minute'),
  CONSTRAINT appt_status_ck CHECK (status IN ('confirmed','cancelled')),
  CONSTRAINT appt_cancelled_state_ck CHECK ((status='confirmed' AND cancelled_at IS NULL) OR (status='cancelled' AND cancelled_at IS NOT NULL)),
  CONSTRAINT appt_version_ck CHECK (version > 0),
  CONSTRAINT appt_dealership_fk FOREIGN KEY (dealership_id) REFERENCES public.dealerships(id) MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT NOT DEFERRABLE,
  CONSTRAINT appt_customer_fk FOREIGN KEY (dealership_id,customer_id) REFERENCES public.customers(dealership_id,id) MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT NOT DEFERRABLE,
  CONSTRAINT appt_vehicle_owner_fk FOREIGN KEY (dealership_id,vehicle_id,customer_id) REFERENCES public.vehicles(dealership_id,id,customer_id) MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT NOT DEFERRABLE,
  CONSTRAINT appt_technician_fk FOREIGN KEY (dealership_id,technician_id) REFERENCES public.technicians(dealership_id,id) MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT NOT DEFERRABLE,
  CONSTRAINT appt_bay_fk FOREIGN KEY (dealership_id,bay_id) REFERENCES public.bays(dealership_id,id) MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT NOT DEFERRABLE,
  CONSTRAINT appt_service_duration_fk FOREIGN KEY (dealership_id,service_type_id,duration_minutes) REFERENCES public.service_types(dealership_id,id,minutes) MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT NOT DEFERRABLE,
  CONSTRAINT appt_skill_fk FOREIGN KEY (dealership_id,technician_id,service_type_id) REFERENCES public.technician_skills(dealership_id,technician_id,service_type_id) MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT NOT DEFERRABLE,
  CONSTRAINT appt_bay_no_overlap EXCLUDE USING gist (dealership_id WITH =, bay_id WITH =, during WITH &&) WHERE (status = 'confirmed') NOT DEFERRABLE,
  CONSTRAINT appt_technician_no_overlap EXCLUDE USING gist (dealership_id WITH =, technician_id WITH =, during WITH &&) WHERE (status = 'confirmed') NOT DEFERRABLE,
  CONSTRAINT appt_vehicle_no_overlap EXCLUDE USING gist (dealership_id WITH =, vehicle_id WITH =, during WITH &&) WHERE (status = 'confirmed') NOT DEFERRABLE
);
CREATE INDEX appt_customer_idx ON public.appointments (dealership_id,customer_id);
CREATE INDEX appt_vehicle_owner_idx ON public.appointments (dealership_id,vehicle_id,customer_id);
CREATE INDEX appt_skill_idx ON public.appointments (dealership_id,technician_id,service_type_id);
CREATE INDEX appt_bay_idx ON public.appointments (dealership_id,bay_id);
CREATE INDEX appt_service_duration_idx ON public.appointments (dealership_id,service_type_id,duration_minutes);
CREATE INDEX appt_tenant_start_idx ON public.appointments (dealership_id,start_at,id);

CREATE TABLE public.outbox_events (
  id uuid NOT NULL,
  dealership_id uuid NOT NULL,
  appointment_id uuid NOT NULL,
  appointment_version integer NOT NULL,
  event_type text NOT NULL,
  schema_version integer NOT NULL DEFAULT 1,
  occurred_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  payload jsonb NOT NULL,
  request_id uuid NOT NULL,
  traceparent text NULL,
  CONSTRAINT outbox_events_pkey PRIMARY KEY (id),
  CONSTRAINT outbox_events_tenant_id_uq UNIQUE (dealership_id,id),
  CONSTRAINT outbox_event_key_uq UNIQUE (dealership_id,appointment_id,appointment_version,event_type),
  CONSTRAINT outbox_dealership_fk FOREIGN KEY (dealership_id) REFERENCES public.dealerships(id) MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT NOT DEFERRABLE,
  CONSTRAINT outbox_appointment_fk FOREIGN KEY (dealership_id,appointment_id) REFERENCES public.appointments(dealership_id,id) MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT NOT DEFERRABLE,
  CONSTRAINT outbox_version_ck CHECK (appointment_version > 0),
  CONSTRAINT outbox_schema_ck CHECK (schema_version = 1),
  CONSTRAINT outbox_type_ck CHECK (event_type IN ('AppointmentConfirmed','AppointmentCancelled','AppointmentRescheduled')),
  CONSTRAINT outbox_type_version_ck CHECK ((event_type='AppointmentConfirmed' AND appointment_version=1) OR (event_type IN ('AppointmentCancelled','AppointmentRescheduled') AND appointment_version>=2)),
  CONSTRAINT outbox_finite_ck CHECK (isfinite(occurred_at)),
  CONSTRAINT outbox_payload_ck CHECK (payload = jsonb_build_object('appointmentId',appointment_id)),
  CONSTRAINT outbox_traceparent_ck CHECK (traceparent IS NULL OR (traceparent ~ '^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$'
     AND substr(traceparent,4,32) <> repeat('0',32) AND substr(traceparent,37,16) <> repeat('0',16)))
);
CREATE INDEX outbox_occurred_idx ON public.outbox_events (occurred_at,id);
