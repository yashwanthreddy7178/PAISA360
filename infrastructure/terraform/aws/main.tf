# Account-level resources shared by E2 and E3: the image repository, GitHub
# OIDC trust and a budget alert. Each environment gets its own Lambda function,
# execution role and deploy role from modules/api-lambda.

data "aws_caller_identity" "current" {}

locals {
  account_id    = data.aws_caller_identity.current.account_id
  function_arns = "arn:aws:lambda:${var.region}:${local.account_id}:function:paisa360-*"

  # GitHub's immutable OIDC subject, owner@id/name@id. A deleted and recreated
  # repository with the same name gets new IDs, so it cannot assume the roles.
  github_owner              = split("/", var.github_repository)[0]
  github_name               = split("/", var.github_repository)[1]
  github_subject_repository = "${local.github_owner}@${var.github_owner_id}/${local.github_name}@${var.github_repository_id}"
}

resource "aws_ecr_repository" "api" {
  name                 = "paisa360-api"
  image_tag_mutability = "IMMUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }

  encryption_configuration {
    encryption_type = "AES256"
  }
}

# Keep enough history for promotion and rollback. Lambda needs the image to
# stay in the repository while a function uses it.
resource "aws_ecr_lifecycle_policy" "api" {
  repository = aws_ecr_repository.api.name
  policy = jsonencode({
    rules = [
      {
        rulePriority = 1
        description  = "Expire untagged images after 7 days"
        selection = {
          tagStatus   = "untagged"
          countType   = "sinceImagePushed"
          countUnit   = "days"
          countNumber = 7
        }
        action = { type = "expire" }
      },
      {
        rulePriority = 2
        description  = "Keep the 30 most recent images"
        selection = {
          tagStatus   = "any"
          countType   = "imageCountMoreThan"
          countNumber = 30
        }
        action = { type = "expire" }
      },
    ]
  })
}

data "aws_iam_policy_document" "ecr_lambda_pull" {
  statement {
    sid     = "LambdaPull"
    actions = ["ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }

    condition {
      test     = "StringLike"
      variable = "aws:sourceArn"
      values   = [local.function_arns]
    }
  }
}

resource "aws_ecr_repository_policy" "api" {
  repository = aws_ecr_repository.api.name
  policy     = data.aws_iam_policy_document.ecr_lambda_pull.json
}

# One GitHub OIDC provider per account. If the account already has one, import
# it: terraform import aws_iam_openid_connect_provider.github <provider ARN>
resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

# Alerts on gross usage, before credits, so credits cannot hide a runaway cost.
resource "aws_budgets_budget" "monthly" {
  name         = "paisa360-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  cost_types {
    include_credit = false
    include_refund = false
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 50
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.budget_email]
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = [var.budget_email]
  }
}

module "api" {
  source   = "./modules/api-lambda"
  for_each = var.environments

  environment               = each.key
  image_uri                 = lookup(var.api_image_uri, each.key, "")
  ecr_repository_arn        = aws_ecr_repository.api.arn
  github_subject_repository = local.github_subject_repository
  oidc_provider_arn         = aws_iam_openid_connect_provider.github.arn
  allow_image_push          = each.key == "e2"
  # Only an environment with Plaid gets the scheduled Plaid worker (PFA1-135).
  enable_worker = contains(var.plaid_environments, each.key)
}
