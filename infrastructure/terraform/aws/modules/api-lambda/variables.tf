variable "environment" {
  description = "e2 or e3."
  type        = string
}

variable "image_uri" {
  description = "Bootstrap image as repository@sha256 digest. Empty skips the function until an image exists."
  type        = string
  default     = ""
}

variable "ecr_repository_arn" {
  description = "Repository that holds the API image."
  type        = string
}

variable "github_subject_repository" {
  description = "Repository part of the GitHub OIDC subject, as owner@owner-id/name@repository-id."
  type        = string
}

variable "oidc_provider_arn" {
  description = "GitHub Actions OIDC provider."
  type        = string
}

variable "enable_worker" {
  description = "Create the scheduled Plaid worker. An environment without Plaid has nothing for it to do."
  type        = bool
  default     = true
}

variable "allow_image_push" {
  description = "Let this environment's deploy role push images. E3 only promotes digests built for E2."
  type        = bool
  default     = true
}

variable "memory_mb" {
  description = "Lambda memory. CPU scales with memory up to one vCPU at 1769 MB. Importing the API takes about 3 s on one vCPU and 6 s at 1024 MB, and Lambda allows 10 s for startup."
  type        = number
  default     = 2048
}

variable "timeout_seconds" {
  description = "Lambda timeout per request."
  type        = number
  default     = 30
}

variable "worker_timeout_seconds" {
  description = "Lambda timeout for one worker run. A run that times out rolls back its current job, and the next run retries it."
  type        = number
  default     = 300
}

variable "worker_schedule" {
  description = "How often EventBridge Scheduler runs the worker. After Plaid Link, accounts appear within about this interval."
  type        = string
  default     = "rate(1 minute)"
}

variable "log_retention_days" {
  description = "CloudWatch log retention."
  type        = number
  default     = 30
}
