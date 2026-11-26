# T6 tenant API evidence

The inherited T5 input was `2b71abf280b7d4687c2566c3a967c4bae8d9e611`. The Node 22.22.3 baseline completed 399 tests, all four security gates and server smoke in host diagnostic mode. [Inherited run](inherited.txt)

| Criterion | Observable assertion |
| --- | --- |
| JWT-VERIFY | Signed claims, issuer, audience, algorithm, signature and bounded clock tolerance at HTTP entry |
| TENANT-DENIAL | Route/body scope disagreement before pool checkout |
| SUBJECT-SCOPE | Independent same-tenant receipts and uniform denied targets with unchanged rows |
| AUTHENTICATED-LIMIT and SOURCE-LIMIT | Exact fixed-window quota, identity isolation, socket IP, reset and Retry-After |
| SERIALIZED-CONTRACT | Validate actual wire bodies against operations from the served Swagger document |
| SECRET-CANARIES | Capture actual process logs and serialized parser, database and routing failures |
| CLIENT | Missing-client fixture, runnable curl examples and real Swagger browser capture |
