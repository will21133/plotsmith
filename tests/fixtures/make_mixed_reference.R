# Mixed designs with the R package car: Type III, Greenhouse–Geisser. Reads and completes mixed_reference.json.
library(car); library(jsonlite); options(contrasts = c("contr.sum", "contr.poly"))
f <- "mixed_reference.json"; q <- fromJSON(f, simplifyVector = FALSE)
for (i in seq_along(q)) {
  Y <- do.call(rbind, lapply(q[[i]]$groups, function(g) do.call(rbind, lapply(g, unlist)))); g <- factor(rep(seq_along(q[[i]]$groups), sapply(q[[i]]$groups, length)))
  k <- ncol(Y); m <- lm(Y ~ g); cond <- factor(seq_len(k)); s <- summary(Anova(m, idata = data.frame(cond), idesign = ~cond, type = 3), multivariate = FALSE)
  u <- unclass(s$univariate.tests); one <- function(n) list(ss = u[n, "Sum Sq"], df1 = u[n, "num Df"], sse = u[n, "Error SS"], df2 = u[n, "den Df"], F = u[n, "F value"], p = u[n, "Pr(>F)"])
  q[[i]]$car <- list(between = one("g"), within = one("cond"), interaction = one("g:cond"))
  # A singular error matrix (very few subjects) leaves car without corrections
  a <- unclass(s$pval.adjustments)
  if (k > 2 && NROW(a) && isTRUE(a["cond", "GG eps"] > 0)) { q[[i]]$car$eps <- a["cond", "GG eps"]; q[[i]]$car$within$pgg <- a["cond", "Pr(>F[GG])"]; q[[i]]$car$interaction$pgg <- a["g:cond", "Pr(>F[GG])"] }
}
writeLines(toJSON(q, auto_unbox = TRUE, digits = NA), f)
