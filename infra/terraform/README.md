# SignalBridge Terraform Baseline

This directory maps the local Docker architecture to a practical AWS production shape. It includes Terraform modules for ECS/Fargate services, RDS PostgreSQL, ElastiCache Redis, ECR images, an ALB, IAM roles, Secrets Manager, CloudWatch logs, Cloud Map service discovery, and staging/prod environment compositions.

The local system uses BullMQ on Redis. A production build can keep Redis-backed BullMQ for moderate throughput or migrate the queue boundary to SQS/Kafka while retaining the transactional outbox table.

## Modules

- `modules/networking`: VPC, subnets, route tables, security groups.
- `modules/ecs-service`: reusable Fargate service definition.
- `modules/rds-postgres`: PostgreSQL cluster and parameter groups.
- `modules/elasticache-redis`: Redis replication group.
- `modules/ecr`: image repositories.
- `modules/secrets`: Secrets Manager entries and secret ARN outputs.
- `modules/alb`: public ingress and target groups.
- `modules/iam`: execution/task roles.
- `modules/cloudwatch`: log groups and retention.

## Environments

- `envs/staging`: smaller instance sizes and permissive scaling.
- `envs/prod`: multi-AZ database/cache, longer log retention, and higher service desired counts.

Both environments deploy API, dashboard, workers, and the included provider simulator. Workers reach the provider simulator through private Cloud Map DNS. Because the provider simulator keeps scenario overrides and idempotency attempt state in memory, the baseline runs it as a single task. The webhook receiver demo remains a local or one-off test utility; seeded non-production runs that need it should provide `WEBHOOK_RECEIVER_URL` to that seed or smoke-test task instead of adding the demo receiver to the long-running service set.

Environment secrets are intentionally variables, not defaults. Provide them through encrypted tfvars, CI secret injection, or a secure Terraform Cloud variable set.
