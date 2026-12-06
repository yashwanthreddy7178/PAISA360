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

variable "allow_image_push" {
  description = "Let this environment's deploy role push images. E3 only promotes digests built for E2."
  type        = bool
  default     = true
}

variable "memory_mb" {
  description = "Lambda memory. More memory also gives more CPU, which shortens cold starts."
  type        = number
  default     = 1024
}

variable "timeout_seconds" {
  description = "Lambda timeout per request."
  type        = number
  default     = 30
}

variable "log_retention_days" {
  description = "CloudWatch log retention."
  type        = number
  default     = 30
}
