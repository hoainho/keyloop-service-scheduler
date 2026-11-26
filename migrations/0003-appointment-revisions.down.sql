ALTER TABLE public.outbox_events DROP CONSTRAINT outbox_revision_fk;
DROP TRIGGER capture_appointment_revision ON public.appointments;
DROP FUNCTION public.capture_appointment_revision();
DROP TABLE public.appointment_revisions;
DROP FUNCTION public.reject_revision_change();
