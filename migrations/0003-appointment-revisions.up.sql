-- Freeze T4 writers through the copy, trigger installation and immediate FK validation.
LOCK TABLE public.appointments, public.outbox_events IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE public.appointment_revisions (
  dealership_id uuid NOT NULL,
  appointment_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  status text NOT NULL,
  customer_id uuid NOT NULL,
  vehicle_id uuid NOT NULL,
  service_type_id uuid NOT NULL,
  duration_minutes integer NOT NULL,
  technician_id uuid NOT NULL,
  bay_id uuid NOT NULL,
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  cancelled_at timestamptz,
  PRIMARY KEY (dealership_id, appointment_id, version),
  FOREIGN KEY (dealership_id, appointment_id) REFERENCES public.appointments(dealership_id,id)
    ON UPDATE RESTRICT ON DELETE RESTRICT
);

-- Only the still-confirmed original row can substantiate a T4 Confirmed event.
-- A row without events can supply its current snapshot. The FK rejects any
-- historical event for which this database no longer has the emitting state.
INSERT INTO public.appointment_revisions
  (dealership_id, appointment_id, version, status, customer_id, vehicle_id, service_type_id, duration_minutes, technician_id, bay_id, start_at, end_at, created_at, cancelled_at)
SELECT a.dealership_id, a.id, a.version, a.status, a.customer_id, a.vehicle_id, a.service_type_id, a.duration_minutes, a.technician_id, a.bay_id, a.start_at, a.end_at, a.created_at, a.cancelled_at
FROM public.appointments a
WHERE (a.status = 'confirmed' AND a.version = 1)
   OR NOT EXISTS (SELECT 1 FROM public.outbox_events e
                  WHERE (e.dealership_id,e.appointment_id) = (a.dealership_id,a.id));

ALTER TABLE public.outbox_events ADD CONSTRAINT outbox_revision_fk
  FOREIGN KEY (dealership_id,appointment_id,appointment_version)
  REFERENCES public.appointment_revisions(dealership_id,appointment_id,version)
  ON UPDATE RESTRICT ON DELETE RESTRICT NOT DEFERRABLE;

-- Capture the actual resulting row in its writer's transaction, before the
-- next outbox INSERT. A failed receipt or outbox write rolls this back too.
CREATE FUNCTION public.capture_appointment_revision() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.version <> OLD.version THEN
    INSERT INTO public.appointment_revisions
      (dealership_id, appointment_id, version, status, customer_id, vehicle_id, service_type_id, duration_minutes, technician_id, bay_id, start_at, end_at, created_at, cancelled_at)
    VALUES (NEW.dealership_id, NEW.id, NEW.version, NEW.status, NEW.customer_id, NEW.vehicle_id, NEW.service_type_id, NEW.duration_minutes, NEW.technician_id, NEW.bay_id, NEW.start_at, NEW.end_at, NEW.created_at, NEW.cancelled_at);
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER capture_appointment_revision AFTER INSERT OR UPDATE OF version
  ON public.appointments FOR EACH ROW EXECUTE FUNCTION public.capture_appointment_revision();

CREATE FUNCTION public.reject_revision_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Appointment revision is immutable' USING ERRCODE = '55000';
END
$$;
CREATE TRIGGER immutable_appointment_revision AFTER UPDATE OR DELETE
  ON public.appointment_revisions FOR EACH ROW EXECUTE FUNCTION public.reject_revision_change();
