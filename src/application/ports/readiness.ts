/**
 * Application-owned readiness port. Implementations answer whether the service's
 * backing store can serve traffic right now. They must settle within their own
 * deadline and report failure as `false` rather than leaking infrastructure detail.
 */
export interface ReadinessProbe {
  check(): Promise<boolean>;
}
