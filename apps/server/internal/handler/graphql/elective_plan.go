package gqlH

import (
	"errors"

	"github.com/asari194617/taskly/apps/server/internal/domain"
	"github.com/asari194617/taskly/apps/server/internal/electiveplan"
	gqlShared "github.com/asari194617/taskly/apps/server/internal/handler/graphql/shared"
	"github.com/asari194617/taskly/apps/server/internal/utils"
	graphql "github.com/graphql-go/graphql"
)

func (h *Handler) registerElectivePlanFields(query, mutation *graphql.Object) {
	planType := graphql.NewObject(graphql.ObjectConfig{
		Name: "FifthYearElectivePlan",
		Fields: graphql.Fields{
			"revision":  &graphql.Field{Type: graphql.NewNonNull(graphql.Int)},
			"selection": &graphql.Field{Type: graphql.NewNonNull(graphql.String)},
		},
	})
	query.AddFieldConfig("fifthYearElectivePlan", &graphql.Field{
		Type: graphql.NewNonNull(planType),
		Resolve: func(p graphql.ResolveParams) (any, error) {
			userID, err := h.electivePlanUser(p)
			if err != nil {
				return nil, err
			}
			record, err := electiveplan.Load(h.db.WithContext(p.Context), userID)
			if err != nil {
				utils.CaptureError(err)
				return nil, errors.New("elective selection unavailable")
			}
			return map[string]any{"revision": record.Revision, "selection": record.Selection}, nil
		},
	})
	mutation.AddFieldConfig("saveFifthYearElectivePlan", &graphql.Field{
		Type: graphql.NewNonNull(graphql.Int),
		Args: graphql.FieldConfigArgument{
			"revision":  &graphql.ArgumentConfig{Type: graphql.NewNonNull(graphql.Int)},
			"selection": &graphql.ArgumentConfig{Type: graphql.NewNonNull(graphql.String)},
		},
		Resolve: func(p graphql.ResolveParams) (any, error) {
			userID, err := h.electivePlanUser(p)
			if err != nil {
				return nil, err
			}
			next, err := electiveplan.Save(h.db.WithContext(p.Context), userID, p.Args["revision"].(int), p.Args["selection"].(string))
			if err == nil || errors.Is(err, electiveplan.ErrInvalid) || errors.Is(err, electiveplan.ErrConflict) {
				return next, err
			}
			utils.CaptureError(err)
			return nil, errors.New("elective selection unavailable")
		},
	})
}

func (h *Handler) electivePlanUser(p graphql.ResolveParams) (uint, error) {
	c, ok := gqlShared.FiberCtxFromContext(p.Context)
	if !ok || !utils.UserFromSession(c, h.db, h.rdb) {
		return 0, errors.New("unauthorized")
	}
	return c.Locals("user").(*domain.User).ID, nil
}
