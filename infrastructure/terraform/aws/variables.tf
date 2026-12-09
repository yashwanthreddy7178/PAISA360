variable "region" {
  description = "AWS region. us-west-2 sits next to the Supabase project. deploy_api_lambda.py and deploy-e2.yml pin the same region."
  type        = string
  default     = "us-west-2"
}

variable "github_repository" {
  description = "GitHub repository allowed to deploy, as owner/name."
  type        = string

  validation {
    condition     = can(regex("^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$", var.github_repository))
    error_message = "Use the owner/name form."
  }
}

variable "github_owner_id" {
  description = "Numeric ID of the GitHub repository owner. GitHub OIDC subjects for newer repositories include it."
  type        = number
}

variable "github_repository_id" {
  description = "Numeric ID of the GitHub repository. GitHub OIDC subjects for newer repositories include it."
  type        = number
}

variable "budget_email" {
  description = "Address that receives AWS Budgets alerts."
  type        = string
}

variable "monthly_budget_usd" {
  description = "Monthly spend, before credits, that triggers budget alerts."
  type        = number
  default     = 10
}

variable "environments" {
  description = "Hosted environments to provision. Add e3 when production is approved."
  type        = set(string)
  default     = ["e2"]

  validation {
    condition     = alltrue([for name in var.environments : contains(["e2", "e3"], name)])
    error_message = "Environments are e2 and e3."
  }
}

variable "plaid_environments" {
  description = "Hosted environments with Plaid, which get the scheduled Plaid worker. Add e3 once E3 has its Plaid Production settings."
  type        = set(string)
  default     = ["e2"]

  validation {
    condition     = alltrue([for name in var.plaid_environments : contains(["e2", "e3"], name)])
    error_message = "Plaid environments are e2 and e3."
  }
}

variable "api_image_uri" {
  description = "Bootstrap image per environment, as repository@sha256 digest. The Lambda function is created once an entry exists; later deploys change the image."
  type        = map(string)
  default     = {}
}
