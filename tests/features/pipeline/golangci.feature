Feature: golangci-lint config generation

  Scenario: Generates .golangci.yml for Go projects
    Given a Go project for golangci testing
    When the golangci config is generated
    Then the golangci output should contain 'version: "2"'
    And the golangci output should contain "- staticcheck"

  Scenario: Skips .golangci.yml for non-Go projects
    Given a TypeScript project for golangci testing
    When golangci detection runs
    Then golangci should not be applicable
