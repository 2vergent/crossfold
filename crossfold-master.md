# Crossfold

## Distributed Systems Engineering Lab: Vision, Requirements and Engineering Blueprint

**Project name:** Crossfold\
**Document type:** Project vision and engineering blueprint\
**Status:** Baseline. Architecture decisions are recorded as ADRs and update this document.\
**Primary objective:** Learn and demonstrate system design, distributed systems, database engineering, observability, reliability engineering and cloud infrastructure through a realistic, measurable enterprise workload.

------------------------------------------------------------------------

# 1. Executive Summary

Crossfold is a personal engineering laboratory. It is a maintainable, enterprise-style software ecosystem that produces realistic business data, transactions, events and traffic. Engineering concepts are designed, implemented, measured and tested against that workload.

Crossfold is a deliberately scoped platform. It is not a commercial product and it is not a collection of unrelated portfolio applications.

The platform has three parts:

1.  **Business domains.** Four small domains that create meaningful data relationships and workflows.
2.  **Simulation engine.** Configurable data generation, traffic simulation and fault injection.
3.  **Shared infrastructure and observability layer.** The runtime, telemetry and deployment foundation for every component.

Crossfold enables the owner to:

-   Design systems using high-level design (HLD) and low-level design (LLD).
-   Compare modular monoliths, service boundaries and independently deployable services.
-   Work with relational data, large datasets, indexes, transactions and query optimization.
-   Build synchronous APIs and asynchronous event-driven workflows.
-   Generate repeatable synthetic datasets from thousands to millions of records.
-   Simulate user traffic, bursts, sustained load and background processing.
-   Instrument services and infrastructure with logs, metrics and distributed traces.
-   Deploy locally first, then introduce containers, Kubernetes and cloud infrastructure.
-   Investigate failure modes, capacity limits, recovery behaviour and infrastructure costs.
-   Document architecture decisions and publish reproducible engineering experiments.

The central principle:

> Build the smallest amount of business software necessary to expose a wide variety of meaningful engineering problems.

Crossfold prioritizes engineering depth and measurable learning over the number of applications, services or technologies.

------------------------------------------------------------------------

# 2. Goals and Learning Outcomes

## 2.1 System design

**Outcome:** Translate business requirements into technical architecture and defend the trade-offs.

Topics:

-   Functional and non-functional requirements.
-   Capacity estimation and workload characterization.
-   Domain-driven design and bounded contexts.
-   Modular monolith versus microservices.
-   Service decomposition and ownership.
-   API design, contracts and versioning.
-   Synchronous versus asynchronous communication.
-   Database-per-service and data ownership.
-   Caching and read models.
-   Horizontal and vertical scaling.
-   Load balancing and service discovery.
-   High availability and disaster recovery.
-   Consistency models and distributed transactions.
-   Architectural trade-offs and decision records.

## 2.2 Low-level design and implementation

**Outcome:** Implement maintainable components and business workflows.

Topics:

-   SOLID principles and composition.
-   Design patterns, applied where an actual problem calls for them.
-   Dependency injection and module boundaries.
-   State machines and workflow transitions.
-   Database normalization and constraints.
-   Transactions, locking and concurrency control.
-   Idempotency and deduplication.
-   Error handling and retry policies.
-   API validation and contract testing.
-   Background jobs and scheduling.
-   Unit, integration and end-to-end testing.

## 2.3 Database engineering

**Outcome:** Treat the database as a primary engineering subject. Database work is a major objective of Crossfold, not an implementation detail.

Crossfold builds the ability to:

-   Generate and maintain large, relationally consistent datasets.
-   Explain PostgreSQL storage and query execution.
-   Compare sequential scans, index scans and bitmap scans.
-   Design and evaluate B-tree and BRIN indexes.
-   Apply partitioning and verify partition pruning.
-   Optimize pagination and large result-set retrieval.
-   Measure connection-pool behaviour.
-   Investigate locks, deadlocks and transaction contention.
-   Explain vacuum, autovacuum and table bloat.
-   Compare query performance across data volumes.
-   Separate transactional workloads from analytical workloads.
-   Introduce ClickHouse for analytical workloads once PostgreSQL limits are measured.

## 2.4 Distributed systems

**Outcome:** Understand and handle the problems that appear when work crosses process and service boundaries.

Topics:

-   Message brokers and event-driven architecture.
-   Delivery semantics and duplicate messages.
-   Idempotent consumers.
-   Retry strategies and dead-letter queues.
-   Transactional outbox and inbox patterns.
-   Eventual consistency.
-   Saga orchestration and choreography.
-   Timeouts and circuit breakers.
-   Backpressure and queue management.
-   Distributed tracing and context propagation.
-   Partial failures and dependency outages.
-   Schema evolution and event compatibility.

## 2.5 Observability and reliability engineering

**Outcome:** Explain system behaviour from telemetry, not from assumptions.

Crossfold builds the ability to:

-   Instrument applications with OpenTelemetry.
-   Collect and query metrics.
-   Centralize structured logs.
-   Trace requests across services and asynchronous boundaries.
-   Build service and infrastructure dashboards.
-   Define SLIs and SLOs.
-   Create actionable alerts.
-   Investigate latency, errors and saturation.
-   Perform incident analysis and write postmortems.
-   Measure recovery and availability.

## 2.6 Cloud engineering and operations

**Outcome:** Deploy, secure and operate the platform, one layer at a time.

Topics:

-   Linux and server administration.
-   Docker and container lifecycle.
-   Kubernetes workloads and networking.
-   ConfigMaps, Secrets and service configuration.
-   Ingress and load balancing.
-   Resource requests, limits and probes.
-   Horizontal Pod Autoscaling.
-   Persistent storage and backups.
-   Infrastructure as Code with Terraform.
-   CI/CD and deployment strategies.
-   IAM, network security and secret management.
-   Cloud cost estimation and optimization.
-   Backup restoration and disaster recovery.

------------------------------------------------------------------------

# 3. Product Scope: A Small Enterprise Simulation Platform

Crossfold represents a fictional organization with four related business domains.

Each domain contains only the functionality needed to create meaningful data relationships and realistic workloads. Crossfold does not recreate complete commercial products such as Workday, ServiceNow or SharePoint.

## 3.1 Business domains

### Domain A: Work Management

**Purpose:** Represent employees, departments, work items and operational workflows.\
**Activation:** Milestone 1.

Core entities:

-   Employee
-   Department
-   Team
-   Role
-   Work item
-   Ticket
-   Assignment
-   Approval
-   Comment
-   Status history
-   SLA policy
-   Activity event

Operations:

-   Create and update employees.
-   Assign employees to departments and teams.
-   Create and assign tickets.
-   Change ticket status.
-   Submit and approve requests.
-   Track SLA deadlines and escalations.
-   Search and filter work items.
-   Retrieve employee and department activity.

Engineering focus:

-   Relational modeling and hierarchical relationships.
-   Filtering, sorting and pagination.
-   Transactional updates.
-   State machines.
-   Scheduled jobs.
-   SLA calculations.
-   Audit history.
-   Read-heavy query optimization.

### Domain B: Asset Management

**Purpose:** Represent the lifecycle of enterprise hardware and other allocated assets.\
**Activation:** Milestone 1.

Core entities:

-   Asset
-   Asset category
-   Asset model
-   Vendor
-   Location
-   Allocation
-   Transfer
-   Maintenance record
-   Warranty
-   Asset status history

Operations:

-   Register assets.
-   Allocate assets to employees.
-   Transfer assets between employees or locations.
-   Record maintenance.
-   Track warranties.
-   Recover assets when employees leave.
-   Reconcile inventory.
-   Retrieve asset lifecycle history.

Engineering focus:

-   Concurrent allocation.
-   State transitions.
-   Transaction boundaries.
-   Reconciliation jobs.
-   Historical records.
-   Bulk ingestion.
-   Relationship consistency.

### Domain C: Document Processing

**Purpose:** Provide a realistic asynchronous file-processing workload.\
**Activation:** Milestone 4.

Core entities:

-   Document
-   Document version
-   Document metadata
-   Processing job
-   Processing status
-   Extracted metadata
-   Processing error
-   Access record

Operations:

-   Upload documents.
-   Store file objects separately from metadata.
-   Calculate checksums.
-   Process documents asynchronously.
-   Extract metadata.
-   Generate previews.
-   Index searchable content.
-   Retry failed processing.
-   Track processing status.

Engineering focus:

-   Object storage.
-   Multipart uploads.
-   Streaming and large-file handling.
-   Worker pools.
-   Message queues.
-   Retry and dead-letter policies.
-   Backpressure.
-   Eventual consistency.
-   Search indexing.

Malware scanning and external integrations are represented by safe, deterministic processing simulations.

### Domain D: Analytics and Reporting

**Purpose:** Provide analytical workloads built on operational activity.\
**Activation:** PostgreSQL-based reports begin in Milestone 3. ClickHouse arrives in Milestone 9.

Reports:

-   Ticket volume by department.
-   SLA compliance.
-   Employee activity.
-   Asset utilization.
-   Document-processing throughput.
-   Processing failure rates.
-   Operational trends over time.
-   Department-level summaries.

Engineering focus:

-   OLTP versus OLAP.
-   Aggregations and materialized views.
-   Batch processing.
-   Change data capture.
-   Data pipelines.
-   Data freshness.
-   Data warehouse modeling.
-   ClickHouse and analytical query optimization.

Analytics consumes data from the operational platform. It stays a reporting layer and does not grow into another large business application.

## 3.2 Future domains

The following domains are candidates for future extension:

-   Finance and expense management.
-   Procurement and vendor management.
-   Identity and access management.
-   IoT telemetry ingestion.
-   Security operations.
-   Logistics and supply chain.
-   Enterprise search and data governance.

A future domain joins Crossfold only when it introduces an engineering challenge the existing domains cannot explore.

------------------------------------------------------------------------

# 4. Architecture Philosophy

## 4.1 Start simple and evolve

Crossfold starts as a modular monolith for closely related business functionality. Independently deployable services appear where they provide meaningful learning value.

The initial deployment structure:

1.  Work Management API.
2.  Asset Management, a module inside the Work Management deployable until a measured reason justifies separation.
3.  Document Processing Worker.
4.  Analytics ingestion and reporting process.
5.  Data and traffic simulation tooling.

The number of deployables is an architectural decision, not a target. Modules are never split into microservices to increase service count.

## 4.2 Service and data ownership

When a module becomes an independently deployable service:

-   It owns its business logic.
-   It owns its database schema or database.
-   Other services interact with it through documented contracts.
-   Other services never modify its tables directly.
-   Cross-domain workflows use explicit APIs or events.

In local development, multiple schemas or databases share one PostgreSQL instance. Physical database separation is not required at the start.

## 4.3 Established infrastructure, not custom infrastructure

Crossfold uses established infrastructure components and never implements infrastructure products from scratch.

-   PostgreSQL is the database.
-   RabbitMQ is the message broker.
-   Redis is the cache.
-   S3-compatible object storage holds files.
-   OpenTelemetry is the telemetry standard.
-   Kubernetes arrives only after containerized services run reliably.

The learning objective is to understand, configure, operate and evaluate these components.

------------------------------------------------------------------------

# 5. Simulation Engine: A First-Class Project Component

The simulation engine is one of the most important parts of Crossfold.

It is independent of the business applications and needs no polished user interface.

It has three capabilities.

## 5.1 Synthetic data generation

The generator produces realistic, configurable and repeatable datasets.

Entity targets:

  Entity                   Initial target   Larger target
  ---------------------- ---------------- ---------------
  Employees                         1,000         100,000
  Assets                            5,000         500,000
  Tickets / work items            100,000      10,000,000
  Document metadata                10,000       1,000,000
  Audit events                  1,000,000     100,000,000

These are experimental targets. Measured row sizes, available storage and available compute set the actual targets.

The generator supports:

-   Configurable entity counts.
-   Configurable batch sizes.
-   Deterministic random seeds.
-   Referentially consistent relationships.
-   Realistic timestamps and historical distributions.
-   Configurable status distributions.
-   Skewed workloads, such as departments with different activity levels.
-   Repeatable dataset versions.
-   Incremental generation.
-   Data validation and generation summaries.
-   Safe cleanup and reset procedures.

Large datasets load through bulk mechanisms such as PostgreSQL `COPY`. The generator streams records and never holds millions of JavaScript objects in memory.

Example interface:

``` bash
npm run seed -- \
  --employees 100000 \
  --assets 500000 \
  --tickets 10000000 \
  --batch-size 10000 \
  --seed 42
```

The final command shape follows the repository design.

## 5.2 Traffic simulation

k6 models user and system behaviour.

Virtual user profiles:

-   Employee browsing and updating work items.
-   IT support agent searching and updating tickets.
-   Manager approving requests.
-   Asset administrator allocating equipment.
-   User uploading and retrieving documents.
-   Analyst generating reports.

Traffic profiles:

-   Normal working-day traffic.
-   Morning traffic spikes.
-   Month-end reporting.
-   Sustained workloads.
-   Sudden incident surges.
-   Bulk document uploads.
-   Read-heavy traffic.
-   Write-heavy traffic.
-   Mixed workloads.

Measurements:

-   Requests per second.
-   Throughput.
-   p50, p95 and p99 latency.
-   Error rate.
-   Timeout rate.
-   Active virtual users.
-   Queue depth.
-   Database connections.
-   CPU, memory and disk utilization.

Throughput is measured with arrival-rate scenarios (k6 `constant-arrival-rate` and `ramping-arrival-rate` executors). A fixed number of virtual users does not equal a fixed request rate.

## 5.3 Failure and fault simulation

Controlled failures begin once the basic system is stable.

Faults:

-   Terminate a worker.
-   Stop a dependent service.
-   Introduce latency.
-   Return intermittent errors.
-   Generate duplicate messages.
-   Slow message consumers.
-   Exhaust a test connection pool.
-   Introduce deliberately slow database queries.
-   Simulate a broker outage.
-   Restart application instances during traffic.

Every experiment has a hypothesis, a procedure, measurements and a conclusion.

Fault injection runs in isolation from production systems and from any unrelated personal data.

------------------------------------------------------------------------

# 6. Database and Storage Strategy

## 6.1 Primary transactional database

PostgreSQL is the primary database.

Reasons:

-   Strong relational capabilities.
-   Transactions and constraints.
-   Rich indexing options.
-   Query-plan inspection.
-   Partitioning.
-   Mature tooling.
-   Existing familiarity.

Crossfold explores PostgreSQL deeply before adding any other database.

## 6.2 Analytical database

ClickHouse is the later analytical database. It serves:

-   High-volume event analytics.
-   Time-based aggregations.
-   Operational reporting.
-   Large analytical queries.
-   OLTP versus OLAP comparisons.

ClickHouse enters Crossfold when a measured PostgreSQL analytical workload justifies it.

## 6.3 Cache

Redis serves:

-   Frequently accessed data.
-   Temporary state.
-   Caching experiments.
-   Rate limiting.
-   Distributed coordination experiments where they fit.

Every caching change measures hit rate, invalidation behaviour and consistency trade-offs.

## 6.4 Object storage

S3-compatible object storage holds document content.

PostgreSQL holds document metadata and lifecycle state. Large file contents stay out of ordinary relational rows, except in an experiment that tests that alternative on purpose.

## 6.5 Data volume and storage planning

Large row counts do not automatically require expensive infrastructure. Representative data produces the storage estimates.

Storage planning accounts for:

-   Heap storage.
-   Index storage.
-   TOAST storage.
-   WAL.
-   Temporary query space.
-   Vacuum and maintenance overhead.
-   Backups.
-   Growth headroom.

Raw row-size estimates do not equal actual PostgreSQL storage consumption. Every generated dataset ships with a storage report.

------------------------------------------------------------------------

# 7. Hosting and Cost Strategy

Cost control is a core project requirement.

Ordinary development and most experiments run without paid cloud infrastructure.

## 7.1 Environment A: Local development

Uses:

-   Application development.
-   Docker Compose.
-   Data generation.
-   Integration testing.
-   Small and medium datasets.
-   k6 testing.
-   Observability experiments.

## 7.2 Environment B: Low-cost or free cloud infrastructure

A self-managed PostgreSQL deployment on an eligible Oracle Cloud Always Free Ampere A1 instance is the candidate for persistent database experiments.

Published free-tier allocations, regional capacity, eligibility, storage and service terms are verified before provisioning.

Uses:

-   Persistent PostgreSQL.
-   Remote application deployment.
-   Networking experiments.
-   Remote database access.
-   Basic cloud operations.

Not every cloud resource is free. Usage is monitored, and budgets or alerts are configured wherever the provider offers them.

## 7.3 Environment C: Temporary paid infrastructure

Paid infrastructure is optional and exists only for a specific experiment.

Examples:

-   Larger Kubernetes clusters.
-   Multiple database instances.
-   Replication and failover experiments.
-   Distributed load generation.
-   Larger compute and storage configurations.

Temporary resources are shut down or deleted when the experiment ends.

## 7.4 Initial hosting principle

Crossfold does not run every component on one small free VM.

The initial hybrid arrangement:

-   **Local machine:** application development, simulation and observability.
-   **Cloud VM:** persistent database or selected remote services.
-   **Local Docker Compose:** integration environment.
-   **Local Kubernetes:** orchestration learning.
-   **Cloud Kubernetes:** later, optional experiments.

Cloud infrastructure arrives incrementally.

## 7.5 Backups

A free-tier VM or storage allocation is not a backup strategy.

Crossfold establishes:

-   Automated database backups.
-   Backup retention.
-   Independent backup storage.
-   Periodic restore tests.
-   Backup of document and object storage.
-   Recovery documentation.

No important dataset depends on a single VM or volume.

------------------------------------------------------------------------

# 8. Technology Stack

The stack starts small. Every technology answers a specific engineering question.

  Area                  Initial choice          Later exploration
  --------------------- ----------------------- ---------------------------------------
  Language              TypeScript              Python or Go for selected workloads
  Runtime               Node.js                 Additional runtimes when justified
  Backend               Fastify                 gRPC
  Database              PostgreSQL              Read replicas, partitioning
  Cache                 Redis                   Advanced caching patterns
  Messaging             RabbitMQ                Kafka
  Object storage        S3-compatible storage   Cloud-native object storage
  Analytics             PostgreSQL              ClickHouse
  Containers            Docker                  Container security and optimization
  Local orchestration   Docker Compose          kind or k3d
  Cloud orchestration   Kubernetes              Managed Kubernetes
  Packaging             Plain manifests         Helm
  IaC                   Terraform               Advanced modules and state management
  CI/CD                 GitHub Actions          Progressive delivery
  Instrumentation       OpenTelemetry           Advanced telemetry pipelines
  Metrics               Prometheus              Long-term metrics storage
  Dashboards            Grafana                 Advanced alerting
  Logs                  Loki                    Alternative log backends
  Traces                Tempo                   Trace analysis
  Load testing          k6                      Distributed load generation

A new technology enters Crossfold with an ADR that names its learning objective.

------------------------------------------------------------------------

# 9. Observability Requirements

Every application and worker adopts the following, in milestone order.

## 9.1 Logs

-   Structured JSON logs.
-   Consistent service name and environment fields.
-   Correlation and trace identifiers.
-   Appropriate severity levels.
-   No secrets or sensitive personal data.

## 9.2 Metrics

Application metrics:

-   Request rate.
-   Error rate.
-   Request duration.
-   Active requests.
-   Queue publishing failures.
-   Worker processing duration.
-   Job success and failure counts.

Infrastructure metrics:

-   CPU utilization.
-   Memory utilization.
-   Disk utilization and I/O.
-   Network traffic.
-   Database connections.
-   Database cache hit ratio.
-   Queue depth.

## 9.3 Distributed traces

A trace follows a request across:

-   The API entry point.
-   The business API.
-   Database operations, where instrumentation supports them.
-   Message publishing.
-   Message consumption.
-   Background workers.
-   Downstream services.

Trace context propagates across asynchronous boundaries.

## 9.4 SLOs and alerts

Service-level indicators and objectives:

-   Successful request percentage.
-   p95 API latency.
-   Document processing completion time.
-   Queue processing delay.
-   Background job success rate.

Alerts fire on user or system impact. A resource metric crossing an arbitrary threshold is not an alert condition by itself.

------------------------------------------------------------------------

# 10. Security and Operational Requirements

Security arrives progressively and is never ignored.

Requirements:

-   Environment-based configuration.
-   No committed credentials.
-   Least-privilege service access.
-   Network boundaries.
-   Secure secret handling.
-   Input validation.
-   Authentication and authorization.
-   Audit events for important actions.
-   Dependency vulnerability scanning.
-   Container image hygiene.
-   Safe handling of uploaded files.
-   No real employee, financial or confidential corporate data.

Crossfold uses synthetic identities and generated data only.

Crossfold does not build an identity platform. An established identity provider supplies authentication when it becomes necessary.

------------------------------------------------------------------------

# 11. Repository and Code Organization

Crossfold is a monorepo. This structure simplifies coordinated development, testing and local orchestration.

``` text
crossfold/
│
├── apps/
│   ├── work-management-api/  # Work Management + Asset Management modules, one deployable
│   ├── web/                  # Add when the first UI milestone begins
│   ├── document-processor/   # Add at Milestone 4 if it becomes a separate deployable
│   └── analytics/            # Add only when reporting needs its own deployable
│
├── packages/
│   ├── contracts/
│   ├── observability/
│   ├── logger/
│   ├── testing-utils/
│   └── configuration/
│
├── simulation/
│   ├── data-generator/
│   ├── traffic/
│   ├── scenarios/
│   └── fixtures/
│
├── infrastructure/
│   ├── docker/
│   ├── compose/
│   ├── kubernetes/
│   ├── helm/
│   ├── terraform/
│   └── observability/
│
├── database/
│   ├── migrations/
│   ├── seeds/
│   ├── schemas/
│   └── benchmarks/
│
├── load-tests/
│   ├── k6/
│   ├── profiles/
│   └── results/
│
├── docs/
│   ├── requirements/
│   ├── architecture/
│   ├── hld/
│   ├── lld/
│   ├── adr/
│   ├── experiments/
│   ├── runbooks/
│   └── postmortems/
│
├── scripts/
├── docker-compose.yml
└── README.md
```

A directory is created when it is first needed.

Shared packages hold reusable technical infrastructure and contracts. They never hold business logic that couples independent domains.

------------------------------------------------------------------------

# 12. Engineering Documentation

Documentation is part of the implementation.

## 12.1 Architecture decision records

Every significant decision gets an ADR.

Each ADR contains:

1.  Context and problem.
2.  Requirements and constraints.
3.  Alternatives considered.
4.  Decision.
5.  Positive and negative consequences.
6.  Conditions that justify revisiting the decision.

Planned ADRs:

-   Modular monolith versus microservices.
-   PostgreSQL data ownership.
-   RabbitMQ versus Kafka.
-   REST versus gRPC.
-   Synchronous versus asynchronous workflows.
-   Object storage strategy.
-   Analytics architecture.
-   Local versus cloud hosting.
-   Kubernetes adoption.
-   Observability architecture.

## 12.2 Design documents

Crossfold maintains:

-   Functional requirements.
-   Non-functional requirements.
-   HLD diagrams.
-   LLD diagrams.
-   Database ER diagrams.
-   API specifications.
-   Sequence diagrams.
-   Deployment diagrams.
-   Data flow diagrams.

## 12.3 Experiment reports

Every engineering experiment report contains:

-   Objective.
-   Hypothesis.
-   Environment and configuration.
-   Dataset size and characteristics.
-   Workload profile.
-   Procedure.
-   Measurements.
-   Results.
-   Interpretation.
-   Limitations.
-   Follow-up experiments.

Every number in a report traces to raw results committed to the repository.

## 12.4 Incident postmortems

Every introduced or discovered failure produces a postmortem containing:

-   What happened.
-   User or system impact.
-   Detection method.
-   Timeline.
-   Root cause and contributing factors.
-   Recovery procedure.
-   Preventive improvements.

------------------------------------------------------------------------

# 13. Implementation Roadmap

The roadmap is milestone-based, not deadline-driven. Demonstrated outcomes move the project forward, not elapsed weeks.

## Milestone 0: Project foundation

-   Create the repository.
-   Establish TypeScript and Node.js conventions.
-   Configure linting, formatting and tests.
-   Establish local environment configuration and secret handling.
-   Define initial domain boundaries.
-   Write the first HLD and ADRs.
-   Write the agent instructions file (Section 18).

**Exit criteria:** A reproducible development environment and an agreed initial architecture.

## Milestone 1: Core business functionality

-   Implement Work Management.
-   Implement basic Asset Management.
-   Create PostgreSQL schemas and migrations.
-   Implement APIs, validation and audit events.
-   Add integration tests.
-   Add Docker Compose.

**Exit criteria:** Meaningful end-to-end business operations work locally.

## Milestone 2: Data generation

-   Design realistic entity relationships.
-   Implement deterministic data generation.
-   Implement batched generation and bulk loading.
-   Generate an initial dataset.
-   Measure actual database storage.
-   Validate referential integrity.
-   Record seed duration and throughput.

**Exit criteria:** Repeatable generation of increasingly large datasets.

## Milestone 3: Database experiments

-   Benchmark common queries with `EXPLAIN (ANALYZE, BUFFERS)` and `pg_stat_statements`.
-   Compare indexing strategies.
-   Explore pagination.
-   Measure concurrency and connection pools.
-   Investigate query plans.
-   Evaluate partitioning where the data justifies it.
-   Build the first analytical reports on PostgreSQL.
-   Record resource utilization.

**Exit criteria:** Reproducible database performance reports.

## Milestone 4: Asynchronous processing

-   Introduce RabbitMQ.
-   Implement Document Processing.
-   Add background workers.
-   Implement retries and dead-letter queues.
-   Add idempotent message handling.
-   Implement the transactional outbox pattern.

**Exit criteria:** A reliable asynchronous processing workflow.

## Milestone 5: Traffic simulation

-   Implement k6 scenarios.
-   Define user behaviour profiles.
-   Run baseline workloads.
-   Introduce traffic spikes.
-   Measure latency and throughput.
-   Stand up basic Prometheus metrics and Grafana dashboards.
-   Correlate application and database performance.

**Exit criteria:** Repeatable workload simulations with measurable results.

## Milestone 6: Observability

-   Instrument applications with OpenTelemetry.
-   Centralize logs.
-   Collect metrics.
-   Implement distributed traces.
-   Build dashboards.
-   Define initial SLOs.
-   Configure useful alerts.

**Exit criteria:** Representative failures are diagnosed from telemetry.

## Milestone 7: Kubernetes and cloud

-   Deploy containers to local Kubernetes.
-   Configure Services, Deployments and Ingress.
-   Add resource requests and limits.
-   Configure probes and HPA.
-   Introduce Terraform.
-   Build CI/CD pipelines with dependency and image scanning.
-   Apply IAM and secret management.
-   Deploy selected components to cloud infrastructure.

**Exit criteria:** Reproducible deployments and documented operational procedures.

## Milestone 8: Reliability and capacity experiments

-   Inject service failures.
-   Simulate queue backlogs.
-   Test recovery.
-   Investigate database saturation.
-   Measure horizontal scaling.
-   Test backups and restoration.
-   Estimate cost per workload.
-   Write postmortems.

**Exit criteria:** A documented understanding of system limits, recovery behaviour and scaling trade-offs.

## Milestone 9: Analytics and OLAP

-   Stream operational events into an analytical pipeline.
-   Introduce ClickHouse.
-   Compare PostgreSQL and ClickHouse on the same analytical queries.
-   Measure data freshness.

**Exit criteria:** A measured comparison of OLTP and OLAP approaches on Crossfold data. This milestone can begin any time after Milestone 4.

------------------------------------------------------------------------

# 14. Definition of Success

Crossfold succeeds when it provides repeatable evidence of engineering capability.

The owner can:

1.  Explain the business and technical requirements.
2.  Design an architecture and justify its trade-offs.
3.  Implement maintainable APIs and data models.
4.  Generate millions of consistent records.
5.  Simulate realistic traffic and background workloads.
6.  Identify database and application bottlenecks.
7.  Trace requests across asynchronous and synchronous boundaries.
8.  Diagnose failures using logs, metrics and traces.
9.  Deploy and operate services using containers and Kubernetes.
10. Provision infrastructure using Terraform.
11. Evaluate capacity, availability and infrastructure costs.
12. Restore the system from backups.
13. Communicate findings through ADRs, experiment reports and postmortems.

The number of microservices, the sophistication of the frontend and the size of the cloud bill are not success criteria.

------------------------------------------------------------------------

# 15. Explicit Non-Goals and Guardrails

These guardrails keep Crossfold manageable:

-   Do not build several complete enterprise products.
-   Do not create microservices solely to increase service count.
-   Do not build a polished frontend before the core engineering workflows work.
-   Do not introduce Kafka before the initial messaging workload is understood.
-   Do not introduce Kubernetes before Dockerized local development is stable.
-   Do not pay for managed services when local or low-cost alternatives serve the experiment.
-   Do not generate arbitrary millions of unrelated records.
-   Do not confuse dataset size with throughput or concurrency.
-   Do not introduce databases or frameworks without a concrete learning objective.
-   Do not spend disproportionate time on business features that do not advance the engineering goals.

A small, reliable and measurable system beats a large, incomplete one.

------------------------------------------------------------------------

# 16. Decisions Register

## 16.1 Working decisions

These decisions stand until an ADR changes them.

  Area                       Decision
  -------------------------- -----------------------------------------------
  Project type               Enterprise engineering simulation platform
  Scope                      Medium, four business domains
  Business domains           Work Management, Asset Management, Document Processing, Analytics
  Initial backend            Work Management API with an in-process Asset Management module
  Language                   Node.js + TypeScript
  API framework              Fastify
  Primary database           PostgreSQL
  Database access            SQL-first with node-postgres (`pg`) and versioned SQL migrations; no ORM
  Frontend                   React + TypeScript + Vite
  Monorepo tooling           pnpm workspaces
  Messaging                  RabbitMQ first
  Cache                      Redis
  Analytics database         ClickHouse, Milestone 9
  Containers                 Docker
  Local orchestration        Docker Compose
  Cloud orchestration        Kubernetes, Milestone 7
  Infrastructure as Code     Terraform
  Observability              OpenTelemetry and Grafana ecosystem
  Data generation            Custom TypeScript tooling and PostgreSQL bulk loading
  Traffic simulation         k6
  Repository                 Monorepo
  Hosting                    Local-first, hybrid cloud later
  Cost strategy              Free and low-cost infrastructure wherever practical

## 16.2 Locked Milestone 0 choices

The owner selected the following starting stack. See [ADR 0002](docs/adr/0002-technology-stack.md). Revisit a choice only when an ADR records the reason and trade-offs.

  Area                  Locked choice
  --------------------  --------------------------------------------------------------
  Backend language      TypeScript on Node.js
  API framework         Fastify
  Database              PostgreSQL
  Database access       SQL-first `pg` with versioned SQL migrations; no ORM
  Frontend              React + TypeScript + Vite
  Workspace             pnpm workspaces
  Local development     PostgreSQL in Docker Compose; run apps locally
  First UI              Minimal workflow UI after the API contract is stable
  Authentication        Deferred until a workflow requires it

## 16.3 Remaining decisions

  Decision                          Proposed default                                                        Close by
  --------------------------------- ----------------------------------------------------------------------- --------------------
  Local object storage              An S3-compatible server, selected by comparison                         Spike, Milestone 4
  Cloud resources                   Oracle Always Free candidate, verified before use                       Before Milestone 7
  Local versus remote placement     Follow the hybrid arrangement in Section 7.4                            ADR

Remaining decisions require requirements, an ADR, or a focused experiment. Assumption does not close them.

------------------------------------------------------------------------

# 17. Guiding Principles

**1. Understand before implementing.**\
Design the system and identify trade-offs before writing large amounts of code.

**2. Measure before optimizing.**\
Establish baselines and use evidence to justify changes.

**3. Introduce complexity deliberately.**\
Start with a simple architecture and evolve it when a real limitation appears.

**4. Automate repeatability.**\
Data generation, testing, deployment and experiments are reproducible.

**5. Treat operations as part of software engineering.**\
A service is not complete when its API works.

**6. Learn through controlled failure.**\
Introduce failures, observe behaviour, recover and document the results.

**7. Optimize for engineering depth.**\
The objective is to understand why systems behave as they do, not to accumulate technology names.

------------------------------------------------------------------------

# 18. Working with AI Agents

Crossfold exists to build the owner's engineering ability. AI agents accelerate the work and never replace the learning.

**Roles**

-   The owner makes every architecture decision.
-   Agents propose alternatives, critique designs, implement approved specs and draft documentation.

**Agents handle**

-   Project scaffolding and boilerplate.
-   Draft migrations, test generation and API validation code.
-   k6 scripts, dashboard configuration and Compose files.
-   Documentation templates and first drafts of ADRs, experiment reports and postmortems.
-   Review of query plans and design documents.

**The owner builds by hand**

-   The first asset-allocation transaction and its concurrency handling.
-   The first index designs and the reading of their query plans.
-   The transactional outbox implementation.
-   SLO definitions.
-   Root-cause analysis in postmortems.

**Rules**

-   Every agent task is one vertical slice with acceptance criteria and a test.
-   Every ADR includes the strongest counter-argument to its decision, drafted by an agent.
-   Agents never invent measurements. Every reported number comes from committed raw results.
-   Agents add no technology without an ADR that names its learning objective.
-   A short agent instructions file at the repository root records conventions, guardrails (Section 15) and the definition of done.
-   Claims about free-tier terms, pricing and versions are verified against current official sources before use.

------------------------------------------------------------------------

# 19. Immediate Next Step

The repository, initial backend boundary, technology stack and first-slice scope are recorded in the ADRs and design documents. Refine open field and contract details as implementation requires them.

Implement the first vertical slice in the Work Management API:

-   Create an employee.
-   Register an asset.
-   Allocate the asset to the employee.
-   Retrieve the employee's assets.
-   Return the asset.
-   Retrieve the allocation history and audit record.

Enforce that an asset has at most one active allocation, and persist allocation/return changes atomically with their audit records. This workflow establishes the first meaningful relational model and becomes the foundation for later data generation, concurrency experiments, event processing, observability and load testing.

**Crossfold begins as a working system. It becomes an engineering laboratory through deliberate experiments.**
